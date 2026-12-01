package com.demo.lantransfer.server;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 手机作为“主机”时内置的文件服务。
 * 协议与电脑端 server.js 保持一致，因此两端页面不用改 API 调用方式。
 * 不依赖 Android API，方便在 JVM 上直接跑接口测试。
 */
public class MobileHttpServer {
    public static final int PORT = 8765;
    public static final String APP_ID = "lan-transfer";
    public static final long MAX_FILE_SIZE = 200L * 1024 * 1024;
    private static final Logger LOG = Logger.getLogger("MobileHttpServer");
    private static final long DEVICE_TTL = 25000L;
    private static final byte[] HEAD_END = "\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1);
    private static final Pattern JSON_STRING = Pattern.compile("\"([^\"]+)\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");

    private final File sharedDir;
    private final File metaFile;
    private final String selfId;
    private final String selfName;
    private final String version;
    private final int port;
    private final Properties meta = new Properties();
    private final Map<String, Device> devices = new ConcurrentHashMap<>();
    private ServerSocket serverSocket;
    private ExecutorService pool;
    private volatile boolean running;

    public MobileHttpServer(File root, String selfId, String selfName, String version) {
        this(root, selfId, selfName, version, PORT);
    }

    public MobileHttpServer(File root, String selfId, String selfName, String version, int port) {
        this.sharedDir = new File(root, "shared");
        this.metaFile = new File(sharedDir, ".meta.properties");
        this.selfId = selfId == null ? "" : selfId;
        this.selfName = selfName == null ? "手机" : selfName;
        this.version = version == null ? "1.0.6" : version;
        this.port = port > 0 ? port : PORT;
    }

    public void start() throws IOException {
        if (running) return;
        if (!sharedDir.exists() && !sharedDir.mkdirs()) {
            throw new IOException("无法创建文件目录: " + sharedDir);
        }
        loadMeta();
        serverSocket = new ServerSocket();
        serverSocket.setReuseAddress(true);
        serverSocket.bind(new InetSocketAddress("0.0.0.0", port));
        pool = Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "lan-transfer-http");
            t.setDaemon(true);
            return t;
        });
        running = true;
        Thread acceptor = new Thread(() -> {
            while (running) {
                try {
                    Socket client = serverSocket.accept();
                    pool.execute(() -> handle(client));
                } catch (IOException e) {
                    if (running) LOG.log(Level.FINE, "accept: " + e.getMessage());
                }
            }
        }, "lan-transfer-accept");
        acceptor.setDaemon(true);
        acceptor.start();
        LOG.info("手机文件服务已启动，端口 " + port + "，目录 " + sharedDir);
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {
        }
        if (pool != null) pool.shutdownNow();
        saveMeta();
    }

    public boolean isRunning() {
        return running;
    }

    public File getSharedDir() {
        return sharedDir;
    }

    /* ---------------- 连接处理 ---------------- */

    private void handle(Socket socket) {
        try {
            socket.setSoTimeout(30000);
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();
            byte[] head = readUntil(in, HEAD_END, 64 * 1024);
            if (head == null) return;
            String text = new String(head, StandardCharsets.ISO_8859_1);
            String[] lines = text.split("\r\n");
            if (lines.length == 0) return;
            String[] first = lines[0].split(" ");
            if (first.length < 2) return;
            String method = first[0].toUpperCase(Locale.ROOT);
            String target = first[1];

            Map<String, String> headers = new HashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) {
                    headers.put(lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT),
                            lines[i].substring(colon + 1).trim());
                }
            }

            int qIndex = target.indexOf('?');
            String route = qIndex >= 0 ? target.substring(0, qIndex) : target;
            String query = qIndex >= 0 ? target.substring(qIndex + 1) : "";
            long contentLength = parseLong(headers.get("content-length"), 0L);

            if ("OPTIONS".equals(method)) {
                send(out, 204, "text/plain", new byte[0], null);
                return;
            }

            if ("POST".equals(method) && "/api/upload".equals(route)) {
                handleUpload(in, out, headers, contentLength);
                return;
            }

            byte[] body = null;
            if (contentLength > 0 && contentLength <= MAX_FILE_SIZE + 4096) {
                body = readExact(in, (int) contentLength);
            }
            dispatch(out, method, route, query, headers, body);
        } catch (Exception e) {
            LOG.log(Level.FINE, "处理请求失败: " + e.getMessage());
        } finally {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void dispatch(OutputStream out, String method, String route, String query,
                          Map<String, String> headers, byte[] body) throws IOException {
        if ("GET".equals(method) && "/api/info".equals(route)) {
            sendJson(out, 200, infoJson());
            return;
        }
        if ("POST".equals(method) && "/api/hello".equals(route)) {
            String text = body == null ? "" : new String(body, StandardCharsets.UTF_8);
            String id = jsonString(text, "id");
            String name = jsonString(text, "name");
            String type = jsonString(text, "type");
            String ver = jsonString(text, "version");
            if (id != null && !id.isEmpty()) {
                devices.put(id, new Device(id, name == null || name.isEmpty() ? "未命名设备" : name,
                        "mobile".equals(type) ? "mobile" : "pc", ver, System.currentTimeMillis()));
            }
            sendJson(out, 200, "{\"ok\":true}");
            return;
        }
        if ("GET".equals(method) && "/api/devices".equals(route)) {
            sendJson(out, 200, devicesJson());
            return;
        }
        if ("POST".equals(method) && "/api/refresh".equals(route)) {
            cleanDevices();
            sendJson(out, 200, "{\"ok\":true,\"version\":" + q(version) + ",\"devices\":"
                    + devicesJson().substring("{\"devices\":".length()) + "}");
            return;
        }
        if ("GET".equals(method) && "/api/files".equals(route)) {
            sendJson(out, 200, filesJson());
            return;
        }
        if ("GET".equals(method) && "/api/download".equals(route)) {
            handleDownload(out, param(query, "name"));
            return;
        }
        if ("POST".equals(method) && "/api/delete".equals(route)) {
            String text = body == null ? "" : new String(body, StandardCharsets.UTF_8);
            String name = safeName(jsonString(text, "name"));
            if (name == null) {
                sendJson(out, 400, err("文件名无效"));
                return;
            }
            File file = new File(sharedDir, name);
            if (!file.isFile()) {
                sendJson(out, 404, err("文件不存在"));
                return;
            }
            if (!file.delete()) {
                sendJson(out, 500, err("删除失败"));
                return;
            }
            meta.remove(name);
            saveMeta();
            sendJson(out, 200, "{\"ok\":true}");
            return;
        }
        sendJson(out, 404, err("接口不存在"));
    }

    /* ---------------- 接口实现 ---------------- */

    private void handleUpload(InputStream in, OutputStream out, Map<String, String> headers,
                              long contentLength) throws IOException {
        String name = safeName(decode(headers.get("x-file-name")));
        if (name == null) {
            sendJson(out, 400, err("文件名无效"));
            drain(in, contentLength);
            return;
        }
        if (contentLength > MAX_FILE_SIZE) {
            sendJson(out, 413, err("文件超过 200MB 限制"));
            drain(in, contentLength);
            return;
        }
        String finalName = uniqueName(name);
        File tmp = new File(sharedDir, "." + UUID.randomUUID() + ".part");
        File dest = new File(sharedDir, finalName);
        long total = 0;
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            byte[] buf = new byte[16384];
            long remaining = contentLength;
            while (remaining > 0) {
                int n = in.read(buf, 0, (int) Math.min(buf.length, remaining));
                if (n < 0) break;
                fos.write(buf, 0, n);
                total += n;
                remaining -= n;
                if (total > MAX_FILE_SIZE) {
                    fos.close();
                    if (!tmp.delete()) tmp.deleteOnExit();
                    sendJson(out, 413, err("文件超过 200MB 限制"));
                    return;
                }
            }
        }
        if (!tmp.renameTo(dest)) {
            if (!tmp.delete()) tmp.deleteOnExit();
            sendJson(out, 500, err("保存失败"));
            return;
        }
        String uploader = decode(headers.get("x-uploader"));
        if (uploader.isEmpty()) uploader = "未知设备";
        String target = decode(headers.get("x-target"));
        long now = System.currentTimeMillis();
        setMeta(finalName, uploader, target, total, now);
        String fileJson = "{\"name\":" + q(finalName) + ",\"uploader\":" + q(uploader)
                + ",\"target\":" + q(target) + ",\"size\":" + total
                + ",\"uploadedAt\":" + now + "}";
        sendJson(out, 200, "{\"ok\":true,\"file\":" + fileJson + "}");
    }

    private void handleDownload(OutputStream out, String rawName) throws IOException {
        String name = safeName(decode(rawName));
        File file = name == null ? null : new File(sharedDir, name);
        if (file == null || !file.isFile()) {
            sendJson(out, 404, err("文件不存在"));
            return;
        }
        String encoded = URLEncoder.encode(name, "UTF-8").replace("+", "%20");
        StringBuilder head = new StringBuilder();
        head.append("HTTP/1.1 200 OK\r\n");
        head.append("Content-Type: application/octet-stream\r\n");
        head.append("Content-Length: ").append(file.length()).append("\r\n");
        head.append("Content-Disposition: attachment; filename*=UTF-8''").append(encoded).append("\r\n");
        head.append("Cache-Control: no-store\r\n");
        head.append("Connection: close\r\n");
        appendCors(head);
        head.append("\r\n");
        out.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));
        try (InputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) > 0) out.write(buf, 0, n);
        }
        out.flush();
    }

    private String infoJson() {
        StringBuilder b = new StringBuilder();
        b.append("{\"app\":").append(q(APP_ID));
        b.append(",\"version\":").append(q(version));
        b.append(",\"selfId\":").append(q(selfId));
        b.append(",\"port\":").append(port);
        b.append(",\"addresses\":[");
        String[] ips = lanAddresses();
        for (int i = 0; i < ips.length; i++) {
            if (i > 0) b.append(',');
            b.append(q(ips[i]));
        }
        b.append("],\"maxFileSize\":").append(MAX_FILE_SIZE);
        b.append(",\"serverTime\":").append(System.currentTimeMillis());
        b.append(",\"host\":true}");
        return b.toString();
    }

    private String devicesJson() {
        cleanDevices();
        StringBuilder b = new StringBuilder("{\"devices\":[");
        b.append(deviceJson(selfId, selfName, "mobile", version));
        for (Device d : devices.values()) {
            if (d.id.equals(selfId)) continue;
            b.append(',').append(deviceJson(d.id, d.name, d.type, d.version));
        }
        return b.append("]}").toString();
    }

    private String deviceJson(String id, String name, String type, String ver) {
        return "{\"id\":" + q(id) + ",\"name\":" + q(name) + ",\"type\":" + q(type)
                + ",\"version\":" + q(ver) + ",\"lastSeen\":" + System.currentTimeMillis()
                + ",\"online\":true,\"viaDiscovery\":true}";
    }

    private String filesJson() {
        File[] all = sharedDir.listFiles(f -> f.isFile() && !f.getName().startsWith("."));
        if (all == null) all = new File[0];
        Arrays.sort(all, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        StringBuilder b = new StringBuilder("{\"files\":[");
        boolean first = true;
        for (File f : all) {
            String[] info = getMeta(f.getName());
            if (!first) b.append(',');
            first = false;
            b.append("{\"name\":").append(q(f.getName()));
            b.append(",\"size\":").append(f.length());
            b.append(",\"mtime\":").append(f.lastModified());
            b.append(",\"uploader\":").append(q(info[0]));
            b.append(",\"target\":").append(q(info[1]));
            b.append(",\"uploadedAt\":").append(info[3].isEmpty() ? f.lastModified() : parseLong(info[3], f.lastModified()));
            b.append('}');
        }
        return b.append("]}").toString();
    }

    private void cleanDevices() {
        long now = System.currentTimeMillis();
        for (Map.Entry<String, Device> e : devices.entrySet()) {
            if (now - e.getValue().lastSeen > DEVICE_TTL) devices.remove(e.getKey());
        }
    }

    /* ---------------- 元数据 ---------------- */

    private void loadMeta() {
        meta.clear();
        try (InputStream in = new FileInputStream(metaFile)) {
            meta.load(in);
        } catch (Exception ignored) {
        }
    }

    private void saveMeta() {
        synchronized (meta) {
            try (OutputStream out = new FileOutputStream(metaFile)) {
                meta.store(out, "lan-transfer mobile host metadata");
            } catch (Exception e) {
                LOG.log(Level.FINE, "元数据保存失败: " + e.getMessage());
            }
        }
    }

    private void setMeta(String name, String uploader, String target, long size, long ts) {
        synchronized (meta) {
            meta.setProperty(name, uploader + "\u0001" + target + "\u0001" + size + "\u0001" + ts);
            saveMeta();
        }
    }

    private String[] getMeta(String name) {
        String value;
        synchronized (meta) {
            value = meta.getProperty(name, "");
        }
        String[] parts = value.split("\u0001", -1);
        String[] out = new String[]{"未知设备", "", "", ""};
        for (int i = 0; i < parts.length && i < out.length; i++) out[i] = parts[i];
        return out;
    }

    /* ---------------- 工具 ---------------- */

    private static String[] lanAddresses() {
        java.util.List<String> result = new java.util.ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()
                            && !addr.isLinkLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (!result.contains(ip)) result.add(ip);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return result.toArray(new String[0]);
    }

    private static String safeName(String input) {
        if (input == null) return null;
        String name = input.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[^\\w\\u4e00-\\u9fa5\\u3040-\\u30ff.()（）\\-—_ ]", "_").trim();
        if (name.isEmpty() || ".".equals(name) || "..".equals(name) || name.startsWith(".")) return null;
        return name.length() > 120 ? name.substring(0, 120) : name;
    }

    private String uniqueName(String name) {
        if (!new File(sharedDir, name).exists()) return name;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            String candidate = base + " (" + i + ")" + ext;
            if (!new File(sharedDir, candidate).exists()) return candidate;
        }
        return name;
    }

    private static String decode(String value) {
        if (value == null || value.isEmpty()) return "";
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    private static String param(String query, String key) {
        if (query == null || query.isEmpty()) return "";
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && pair.substring(0, eq).equals(key)) return decode(pair.substring(eq + 1));
        }
        return "";
    }

    private static String jsonString(String json, String key) {
        if (json == null) return null;
        Matcher m = JSON_STRING.matcher(json);
        while (m.find()) {
            if (key.equals(m.group(1))) {
                return m.group(2).replace("\\\"", "\"").replace("\\\\", "\\");
            }
        }
        return null;
    }

    private static String q(String s) {
        if (s == null) s = "";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20) b.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    private static long parseLong(String value, long fallback) {
        try {
            return value == null ? fallback : Long.parseLong(value.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static byte[] readUntil(InputStream in, byte[] end, int limit) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int matched = 0;
        while (buf.size() < limit) {
            int b = in.read();
            if (b < 0) return buf.size() > 0 ? buf.toByteArray() : null;
            buf.write(b);
            if ((b & 0xff) == (end[matched] & 0xff)) {
                matched++;
                if (matched == end.length) return buf.toByteArray();
            } else {
                matched = ((b & 0xff) == (end[0] & 0xff)) ? 1 : 0;
            }
        }
        return null;
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] data = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(data, off, len - off);
            if (n < 0) break;
            off += n;
        }
        return off == len ? data : Arrays.copyOf(data, off);
    }

    private static void drain(InputStream in, long len) throws IOException {
        byte[] buf = new byte[8192];
        long remaining = len;
        while (remaining > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, remaining));
            if (n < 0) break;
            remaining -= n;
        }
    }

    private static void sendJson(OutputStream out, int code, String json) throws IOException {
        send(out, code, "application/json; charset=utf-8", json.getBytes(StandardCharsets.UTF_8), null);
    }

    private static String err(String message) {
        return "{\"error\":" + q(message) + "}";
    }

    private static void send(OutputStream out, int code, String contentType, byte[] body,
                             Map<String, String> extra) throws IOException {
        StringBuilder head = new StringBuilder();
        head.append("HTTP/1.1 ").append(code).append(' ').append(reason(code)).append("\r\n");
        head.append("Content-Type: ").append(contentType).append("\r\n");
        head.append("Content-Length: ").append(body.length).append("\r\n");
        head.append("Cache-Control: no-store\r\n");
        head.append("Connection: close\r\n");
        appendCors(head);
        if (extra != null) {
            for (Map.Entry<String, String> e : extra.entrySet()) {
                head.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            }
        }
        head.append("\r\n");
        out.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.write(body);
        out.flush();
    }

    private static void appendCors(StringBuilder head) {
        head.append("Access-Control-Allow-Origin: *\r\n");
        head.append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
        head.append("Access-Control-Allow-Headers: *\r\n");
    }

    private static String reason(int code) {
        switch (code) {
            case 200: return "OK";
            case 201: return "Created";
            case 204: return "No Content";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 413: return "Payload Too Large";
            case 500: return "Internal Server Error";
            default: return "OK";
        }
    }

    private static class Device {
        final String id;
        final String name;
        final String type;
        final String version;
        long lastSeen;

        Device(String id, String name, String type, String version, long lastSeen) {
            this.id = id;
            this.name = name;
            this.type = type;
            this.version = version;
            this.lastSeen = lastSeen;
        }
    }

    /** 仅用于本地 JVM 接口测试：java MobileHttpServer <root> [port] */
    public static void main(String[] args) throws Exception {
        File root = new File(args.length > 0 ? args[0] : ".");
        int testPort = args.length > 1 ? Integer.parseInt(args[1]) : PORT;
        MobileHttpServer server = new MobileHttpServer(root, "test-host", "测试手机主机", "1.0.6", testPort);
        server.start();
        System.out.println("TEST SERVER READY port=" + testPort + " root=" + server.getSharedDir().getAbsolutePath());
        Thread.currentThread().join();
    }
}
