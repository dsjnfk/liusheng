package com.privatejournal.app;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(JournalStoragePlugin.class);
        registerPlugin(LocalAsrPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
