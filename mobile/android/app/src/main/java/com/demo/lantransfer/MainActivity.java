package com.demo.lantransfer;

import android.os.Bundle;

import com.demo.lantransfer.udp.UdpDiscoveryPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerPlugin(UdpDiscoveryPlugin.class);
        registerPlugin(MobileServerPlugin.class);
    }
}
