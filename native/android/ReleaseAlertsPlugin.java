package com.movenexplore.app;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "ReleaseAlerts", permissions = {
    @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
})
public class ReleaseAlertsPlugin extends Plugin {
    private Intent lastOpenIntent;

    @Override
    public void load() {
        if (getActivity() != null) {
            handleOnNewIntent(getActivity().getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent == null || intent == lastOpenIntent ||
                !ReleaseAlertReceiver.OPEN_RELEASE.equals(intent.getAction()) ||
                intent.getData() == null ||
                !"moven-alert".equals(intent.getData().getScheme())) return;

        String id = intent.getData().getSchemeSpecificPart();
        if (!ReleaseAlertReceiver.isReleaseId(id)) return;

        lastOpenIntent = intent;
        notifyListeners("releaseOpen", new JSObject().put("id", id), true);
    }


    private JSObject reminderCapabilities() {
        return new JSObject()
                .put("enabled",
                        ReleaseAlertReceiver.canNotify(getContext()))
                .put("exactAllowed",
                        ReleaseAlertReceiver.canSchedulePrecisely(getContext()));
    }

    @PluginMethod
    public void capabilities(PluginCall call) {
        call.resolve(reminderCapabilities());
    }

    @PluginMethod
    public void requestExactAlarm(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31 ||
                ReleaseAlertReceiver.canSchedulePrecisely(getContext())) {
            call.resolve(reminderCapabilities().put("opened", false));
            return;
        }

        try {
            Intent intent = new Intent(
                    android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    android.net.Uri.parse(
                            "package:" + getContext().getPackageName()
                    )
            );

            if (getActivity() == null) {
                call.resolve(reminderCapabilities().put("opened", false));
                return;
            }

            getActivity().startActivity(intent);

            call.resolve(reminderCapabilities().put("opened", true));

        } catch (RuntimeException error) {
            call.resolve(reminderCapabilities().put("opened", false));
        }
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermission");
        } else {
            notificationPermission(call);
        }
    }

    @PermissionCallback
    private void notificationPermission(PluginCall call) {
        call.resolve(reminderCapabilities());
    }

    @PluginMethod
    public void synchronize(PluginCall call) {
        JSArray events = call.getArray("events", new JSArray());
        if (events.length() > 250) {
            call.reject("Too many release reminders");
            return;
        }
        try {
            ReleaseAlertReceiver.replace(getContext(), events);
            call.resolve(reminderCapabilities());
        } catch (RuntimeException error) {
            call.reject("Could not synchronize release reminders", error);
        }
    }

    @PluginMethod
    public void trailer(PluginCall call) {
        String id = call.getString("id", "");
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        if (id.isEmpty() || id.length() > 150 || title.length() > 500 || body.length() > 500) {
            call.reject("Invalid trailer notification");
            return;
        }
        ReleaseAlertReceiver.notify(getContext(), id, title, body);
        call.resolve(new JSObject().put("enabled", ReleaseAlertReceiver.canNotify(getContext())));
    }
}
