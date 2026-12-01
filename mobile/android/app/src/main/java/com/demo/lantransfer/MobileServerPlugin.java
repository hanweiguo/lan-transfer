package com.demo.lantransfer;

import com.demo.lantransfer.server.MobileHttpServer;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

/**
 * 手机主机模式：在 APK 内启动一个局域网文件服务，
 * 让同一 Wi-Fi 或热点网络下的另一台手机可以直接连过来互传文件。
 */
@CapacitorPlugin(name = "MobileServer")
public class MobileServerPlugin extends Plugin {
    private MobileHttpServer server;

    @PluginMethod
    public void start(PluginCall call) {
        if (server == null || !server.isRunning()) {
            File root = getContext().getFilesDir();
            server = new MobileHttpServer(root,
                    call.getString("id", ""),
                    call.getString("name", "手机"),
                    call.getString("version", "1.0.6"));
            try {
                server.start();
            } catch (Exception e) {
                call.reject("文件服务启动失败: " + e.getMessage());
                return;
            }
        }
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("port", MobileHttpServer.PORT);
        result.put("dir", server.getSharedDir().getAbsolutePath());
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (server != null) {
            server.stop();
            server = null;
        }
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }

    @PluginMethod
    public void isRunning(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", server != null && server.isRunning());
        call.resolve(result);
    }

    @Override
    protected void handleOnDestroy() {
        if (server != null) {
            server.stop();
            server = null;
        }
        super.handleOnDestroy();
    }
}
