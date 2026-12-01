package com.demo.lantransfer.udp;

import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.Timer;
import java.util.TimerTask;

/**
 * 局域网自动发现：只广播/接受带 lan-transfer 应用标识的 UDP 包。
 * 没有安装本应用的设备不会回应，也不会进入在线列表。
 */
@CapacitorPlugin(name = "UdpDiscovery")
public class UdpDiscoveryPlugin extends Plugin {
    private static final String TAG = "UdpDiscovery";
    private static final String APP_ID = "lan-transfer";
    private static final String VERSION = "1.0.5";
    private static final int PORT = 58765;

    private DatagramSocket socket;
    private Timer timer;
    private String deviceId = "";
    private String deviceName = "手机";
    private int servicePort = 0;
    private boolean hostMode = false;

    @PluginMethod
    public void start(PluginCall call) {
        deviceId = call.getString("id", deviceId);
        deviceName = call.getString("name", deviceName);
        servicePort = call.getInt("port", 0);
        hostMode = call.getBoolean("host", false);
        startSocket();
        broadcast();
        JSObject result = new JSObject();
        result.put("started", socket != null && !socket.isClosed());
        result.put("version", VERSION);
        call.resolve(result);
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        broadcast();
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("ip", getLocalIp());
        call.resolve(result);
    }

    @PluginMethod
    public void getLocalIp(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ip", getLocalIp());
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopSocket();
        call.resolve();
    }

    private synchronized void startSocket() {
        if (socket != null && !socket.isClosed()) return;
        try {
            socket = new DatagramSocket(null);
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress(PORT));
            socket.setBroadcast(true);
        } catch (Exception e) {
            Log.w(TAG, "UDP socket 启动失败: " + e.getMessage());
            socket = null;
            return;
        }

        new Thread(() -> {
            byte[] buf = new byte[2048];
            while (!Thread.currentThread().isInterrupted()
                    && socket != null && !socket.isClosed()) {
                try {
                    DatagramPacket packet = new DatagramPacket(buf, buf.length);
                    socket.receive(packet);
                    String text = new String(packet.getData(), packet.getOffset(),
                            packet.getLength(), StandardCharsets.UTF_8);
                    JSONObject info = new JSONObject(text);
                    if (!APP_ID.equals(info.optString("app", ""))) continue;
                    if (deviceId.equals(info.optString("id", ""))) continue;
                    String kind = info.optString("kind", "");
                    boolean remoteHost = info.optBoolean("host", false);
                    int remotePort = info.optInt("port", 0);
                    // 只连接提供文件服务的设备：电脑端，或开启了主机模式的手机
                    if (!"pc".equals(kind) && !(remoteHost && "mobile".equals(kind))) continue;
                    if (remotePort <= 0) continue;

                    JSObject result = new JSObject();
                    result.put("id", info.optString("id", ""));
                    result.put("name", info.optString("name", remoteHost ? "手机主机" : "电脑"));
                    result.put("version", info.optString("version", ""));
                    result.put("ip", packet.getAddress().getHostAddress());
                    result.put("port", remotePort);
                    result.put("host", remoteHost);
                    notifyListeners("discovered", result);
                } catch (Exception ignored) {
                    // 忽略非本应用的广播或格式错误的包
                }
            }
        }, "lan-transfer-udp-recv").start();

        timer = new Timer("lan-transfer-udp-send", true);
        timer.scheduleAtFixedRate(new TimerTask() {
            @Override
            public void run() {
                broadcast();
            }
        }, 3000, 3000);
    }

    private void broadcast() {
        if (socket == null || socket.isClosed()) return;
        try {
            JSONObject info = new JSONObject();
            info.put("app", APP_ID);
            info.put("version", VERSION);
            info.put("id", deviceId);
            info.put("name", deviceName);
            info.put("kind", "mobile");
            info.put("port", servicePort);
            info.put("host", hostMode);
            byte[] data = info.toString().getBytes(StandardCharsets.UTF_8);
            DatagramPacket packet = new DatagramPacket(data, data.length,
                    InetAddress.getByName("255.255.255.255"), PORT);
            socket.send(packet);
        } catch (Exception e) {
            Log.w(TAG, "广播失败: " + e.getMessage());
        }
    }

    private void stopSocket() {
        if (timer != null) {
            timer.cancel();
            timer = null;
        }
        if (socket != null) {
            socket.close();
            socket = null;
        }
    }

    private String getLocalIp() {
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces.hasMoreElements()) {
                NetworkInterface ni = interfaces.nextElement();
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual()) continue;
                Enumeration<InetAddress> addresses = ni.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    InetAddress address = addresses.nextElement();
                    if (address instanceof Inet4Address && !address.isLoopbackAddress()) {
                        return address.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    @Override
    protected void handleOnDestroy() {
        stopSocket();
        super.handleOnDestroy();
    }
}
