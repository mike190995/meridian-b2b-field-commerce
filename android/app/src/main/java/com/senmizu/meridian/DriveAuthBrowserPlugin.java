package com.senmizu.meridian;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DriveAuthBrowser")
public class DriveAuthBrowserPlugin extends Plugin {

    @PluginMethod
    public void openAuthUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("Invalid OAuth URL.");
            return;
        }

        Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl));
        viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(viewIntent);

        JSObject out = new JSObject();
        out.put("launched", true);
        call.resolve(out);
    }
}
