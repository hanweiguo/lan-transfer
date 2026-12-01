package com.demo.lantransfer;

import android.os.Bundle;

import com.demo.lantransfer.udp.UdpDiscoveryPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate() 之前注册：BridgeActivity.onCreate() 内部会
        // 立即调用 load() 创建 Bridge，之后再 addPlugin 已经来不及，运行时会报
        // "unable find plugin"。registerPlugin 只往 bridgeBuilder 里追加，
        // bridgeBuilder 在对象构造时已初始化，此处调用是安全的。
        registerPlugin(UdpDiscoveryPlugin.class);
        registerPlugin(MobileServerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
