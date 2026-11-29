// SPDX-License-Identifier: AGPL-3.0-or-later
package fi.rangergames;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Map;
import java.util.Queue;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * rg.remote: a page on another screen of the same Wi-Fi (a laptop's or a
 * tablet's browser) follows the game and sends it commands, e.g. an
 * instructor watching a diver in a headset. The app is a small HTTP server:
 *
 *   GET  /CODE/          the game's page (read from the virtual directory
 *                        when the game asked to serve it)
 *   GET  /CODE/events    Server-Sent Events: one "hello" with the client's
 *                        number, then every rg.remote.send() as a message
 *   POST /CODE/send?c=N  the body is a message to the game
 *   GET  /CODE/view.mjpg the headset's view (the left eye, small, 4 a
 *                        second) as Motion JPEG, which an <img> shows; only
 *                        while someone watches does the game copy the eye
 *                        (crates/rg_android/src/xr_android.rs, the mirror)
 *
 * CODE is four digits kept in the app's settings, so the address stays the
 * same from start to start and a phone on the same network that does not
 * know it gets 404. Everything runs on threads of its own: the game thread
 * only queues lines. A client that does not keep up loses the oldest lines
 * (the game sends its state a few times a second; the newest one counts).
 *
 * Events to the game (sensor "remote", the same as web/js/remote.js):
 *   {type: "state", state: "serving" | "off" | "error", url, code, port, reason?}
 *   {type: "open", id, clients}  {type: "leave", id, clients}
 *   {type: "data", from, text}
 */
final class Remote {
    private static final String TAG = "RangerGames";
    private static final int KEEP = 64;
    private final Queue<Object> out;
    private final String code;
    private final Map<Integer, Client> clients = new ConcurrentHashMap<>();
    private volatile ServerSocket server;
    /** set when serving was asked for, before the socket is bound */
    private volatile boolean on;
    private volatile byte[] page = new byte[0];
    private int port;
    private int nextId = 1;

    private final class Client {
        final int id;
        final Socket socket;
        final LinkedBlockingQueue<String> lines = new LinkedBlockingQueue<>();
        Client(int id, Socket s) { this.id = id; this.socket = s; }
    }

    Remote(Context c, Queue<Object> out) {
        this.out = out;
        SharedPreferences p = c.getSharedPreferences("remote", Context.MODE_PRIVATE);
        String k = p.getString("code", "");
        if (k.length() != 4) {
            k = String.valueOf(1000 + new Random().nextInt(9000));
            p.edit().putString("code", k).apply();
        }
        code = k;
    }

    private void emit(JSONObject o) {
        out.add(new String[]{"remote", o.toString()});
    }

    private void state(String s, String reason) {
        try {
            JSONObject o = new JSONObject().put("type", "state").put("state", s);
            if (server != null) o.put("url", "http://" + address() + ":" + port + "/" + code + "/").put("code", code).put("port", port);
            if (reason != null) o.put("reason", reason);
            emit(o);
        } catch (Exception ignored) {
        }
    }

    /** On the game thread. */
    void command(String op, JSONObject a) {
        if ("serve".equals(op)) {
            String path = a != null ? a.optString("page", "") : "";
            byte[] b = path.startsWith("/") ? Engine.read(path) : null;
            page = b != null ? b : "<!doctype html><title>?</title>no page".getBytes(StandardCharsets.UTF_8);
            final int want = a != null ? a.optInt("port", 8790) : 8790;
            if (on && port == want) { if (server != null) state("serving", null); return; }
            stop(true);
            port = want;
            on = true;
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    listen(want);
                }
            }, "rg-remote");
            t.setDaemon(true);
            t.start();
        } else if ("send".equals(op)) {
            if (a == null) return;
            String text = a.optString("text", "");
            for (Client c : clients.values()) {
                // a slow client keeps only the newest lines
                while (c.lines.size() >= KEEP) c.lines.poll();
                c.lines.offer(text);
            }
        } else if ("stop".equals(op)) {
            stop(false);
        }
    }

    private void listen(int want) {
        ServerSocket s;
        try {
            s = new ServerSocket();
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(want));
        } catch (IOException e) {
            Log.w(TAG, "remote: port " + want, e);
            on = false;
            state("error", "port");
            return;
        }
        if (!on) { try { s.close(); } catch (IOException ignored) { } return; }
        server = s;
        Log.i(TAG, "remote: serving on " + address() + ":" + want + "/" + code + "/");
        state("serving", address().equals("127.0.0.1") ? "no-wifi" : null);
        while (server == s) {
            final Socket c;
            try {
                c = s.accept();
            } catch (IOException e) {
                break;
            }
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    handle(c);
                }
            }, "rg-remote-c");
            t.setDaemon(true);
            t.start();
        }
    }

    // ---- one HTTP request ----

    private void handle(Socket s) {
        try {
            s.setSoTimeout(10000);
            InputStream in = s.getInputStream();
            String head = readHead(in);
            if (head == null) { s.close(); return; }
            String[] lines = head.split("\r\n");
            String[] req = lines[0].split(" ");
            if (req.length < 2) { s.close(); return; }
            String method = req[0], target = req[1];
            int length = 0;
            for (int i = 1; i < lines.length; i++) {
                int k = lines[i].indexOf(':');
                if (k > 0 && lines[i].substring(0, k).trim().equalsIgnoreCase("content-length")) {
                    try { length = Integer.parseInt(lines[i].substring(k + 1).trim()); } catch (NumberFormatException ignored) { }
                }
            }
            String path = target, query = "";
            int q = target.indexOf('?');
            if (q >= 0) { path = target.substring(0, q); query = target.substring(q + 1); }
            String base = "/" + code;
            if (path.equals(base)) {
                reply(s, "302 Found", "text/plain", new byte[0], "Location: " + base + "/\r\n");
            } else if (path.equals(base + "/") && method.equals("GET")) {
                reply(s, "200 OK", "text/html; charset=utf-8", page, "Cache-Control: no-store\r\n");
            } else if (path.equals(base + "/events") && method.equals("GET")) {
                events(s);
                return;
            } else if (path.equals(base + "/view.mjpg") && method.equals("GET")) {
                view(s);
                return;
            } else if (path.equals(base + "/send") && method.equals("POST")) {
                byte[] body = new byte[Math.max(0, Math.min(length, 65536))];
                int off = 0, n;
                while (off < body.length && (n = in.read(body, off, body.length - off)) > 0) off += n;
                int from = 0;
                for (String kv : query.split("&")) {
                    if (kv.startsWith("c=")) try { from = Integer.parseInt(kv.substring(2)); } catch (NumberFormatException ignored) { }
                }
                emit(new JSONObject().put("type", "data").put("from", from).put("text", new String(body, 0, off, StandardCharsets.UTF_8)));
                reply(s, "204 No Content", "text/plain", new byte[0], "");
            } else {
                reply(s, "404 Not Found", "text/plain", "not here".getBytes(StandardCharsets.UTF_8), "");
            }
            s.close();
        } catch (Exception e) {
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c, m = 0;
        while ((c = in.read()) >= 0) {
            b.write(c);
            // \r\n\r\n
            m = (c == '\r' || c == '\n') ? m + 1 : 0;
            if (m == 4) return b.toString("UTF-8");
            if (b.size() > 16384) return null;
        }
        return null;
    }

    private static void reply(Socket s, String status, String type, byte[] body, String extra) throws IOException {
        OutputStream o = s.getOutputStream();
        String h = "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length
                + "\r\nConnection: close\r\n" + extra + "\r\n";
        o.write(h.getBytes(StandardCharsets.UTF_8));
        o.write(body);
        o.flush();
    }

    /** A Server-Sent Events stream; holds this thread until the client goes. */
    private void events(Socket s) throws Exception {
        Client c;
        synchronized (this) { c = new Client(nextId++, s); }
        OutputStream o = s.getOutputStream();
        o.write(("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n\r\n"
                + "event: hello\ndata: " + c.id + "\n\n").getBytes(StandardCharsets.UTF_8));
        o.flush();
        s.setSoTimeout(0);
        s.setTcpNoDelay(true);
        clients.put(c.id, c);
        emit(new JSONObject().put("type", "open").put("id", c.id).put("clients", clients.size()));
        try {
            while (server != null && !s.isClosed()) {
                String line = c.lines.poll(15, TimeUnit.SECONDS);
                // a comment now and then: a dead link shows as a failed write
                String chunk = line == null ? ": .\n\n" : "data: " + line.replace("\n", "\ndata: ") + "\n\n";
                o.write(chunk.getBytes(StandardCharsets.UTF_8));
                o.flush();
            }
        } catch (Exception ignored) {
        } finally {
            clients.remove(c.id);
            try { s.close(); } catch (IOException ignored) { }
            try {
                emit(new JSONObject().put("type", "leave").put("id", c.id).put("clients", clients.size()));
            } catch (Exception ignored) {
            }
        }
    }

    // ---- the headset's view ----

    private final Object viewLock = new Object();
    private byte[] jpeg;
    private int jpegSeq;
    private int watchers;
    private Thread copier;

    /** Asks the game for the eye while anyone watches and makes JPEGs of it. */
    private void copy() {
        Bitmap bm = null;
        ByteArrayOutputStream jo = new ByteArrayOutputStream(64 * 1024);
        while (true) {
            synchronized (viewLock) {
                if (watchers == 0 || server == null) { copier = null; return; }
            }
            Engine.mirrorWant();
            byte[] f = null;
            try { f = Engine.mirrorTake(); } catch (Throwable t) { /* no headset */ }
            if (f != null && f.length > 8) {
                int w = ((f[0] & 255) << 24) | ((f[1] & 255) << 16) | ((f[2] & 255) << 8) | (f[3] & 255);
                int h = ((f[4] & 255) << 24) | ((f[5] & 255) << 16) | ((f[6] & 255) << 8) | (f[7] & 255);
                if (w > 0 && h > 0 && f.length >= 8 + w * h * 4) {
                    if (bm == null || bm.getWidth() != w || bm.getHeight() != h) bm = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                    // ARGB_8888 is R, G, B, A in memory, as GL reads it
                    bm.copyPixelsFromBuffer(ByteBuffer.wrap(f, 8, w * h * 4));
                    jo.reset();
                    bm.compress(Bitmap.CompressFormat.JPEG, 70, jo);
                    synchronized (viewLock) {
                        jpeg = jo.toByteArray();
                        jpegSeq++;
                        viewLock.notifyAll();
                    }
                }
            }
            try { Thread.sleep(120); } catch (InterruptedException e) { return; }
        }
    }

    /** One watcher's Motion JPEG stream; holds this thread until it goes. */
    private void view(Socket s) throws Exception {
        OutputStream o = s.getOutputStream();
        o.write(("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=rgframe\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        o.flush();
        s.setSoTimeout(0);
        synchronized (viewLock) {
            watchers++;
            if (copier == null) {
                copier = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        copy();
                    }
                }, "rg-remote-view");
                copier.setDaemon(true);
                copier.start();
            }
        }
        int seen = -1;
        try {
            while (server != null && !s.isClosed()) {
                byte[] j;
                synchronized (viewLock) {
                    if (jpegSeq == seen) viewLock.wait(2000);
                    if (jpegSeq == seen || jpeg == null) continue;
                    j = jpeg;
                    seen = jpegSeq;
                }
                o.write(("--rgframe\r\nContent-Type: image/jpeg\r\nContent-Length: " + j.length + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                o.write(j);
                o.write("\r\n".getBytes(StandardCharsets.UTF_8));
                o.flush();
            }
        } catch (Exception ignored) {
        } finally {
            synchronized (viewLock) { watchers--; }
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    // ---- the address others reach the app at ----

    private static String address() {
        String any = null;
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback()) continue;
                for (InetAddress a : Collections.list(n.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || a.isLoopbackAddress()) continue;
                    String ip = a.getHostAddress();
                    if (n.getName().startsWith("wlan")) return ip;
                    if (any == null && a.isSiteLocalAddress()) any = ip;
                }
            }
        } catch (Exception ignored) {
        }
        return any != null ? any : "127.0.0.1";
    }

    private void stop(boolean quiet) {
        on = false;
        ServerSocket s = server;
        server = null;
        if (s != null) {
            try { s.close(); } catch (IOException ignored) { }
        }
        for (Client c : clients.values()) {
            try { c.socket.close(); } catch (IOException ignored) { }
        }
        if (!quiet && s != null) state("off", null);
    }

    void destroy() {
        stop(true);
    }
}
