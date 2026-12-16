package com.movenexplore.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.Calendar;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class ReleaseAlertReceiver extends BroadcastReceiver {
    private static final String ACTION = "com.movenexplore.app.RELEASE_ALERT";
    private static final String CHANNEL = "moven_releases";
    static final String OPEN_RELEASE = "com.movenexplore.app.OPEN_RELEASE";

    static boolean isReleaseId(String id) {
        return id != null && id.length() <= 150 &&
                id.matches("(movie:[1-9][0-9]*|episode:[1-9][0-9]*:[0-9]+:[1-9][0-9]*):[0-9]{4}-[0-9]{2}-[0-9]{2}:[0-9]+(?::v2:[1-9][0-9]{0,15})?");
    }

    static boolean canSchedulePrecisely(Context context) {
        AlarmManager alarm =
                context.getSystemService(AlarmManager.class);

        return alarm != null &&
                (Build.VERSION.SDK_INT < 31 ||
                        alarm.canScheduleExactAlarms());
    }

    static boolean canNotify(Context context) {
        return (Build.VERSION.SDK_INT < 33 ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
                && NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    private static SharedPreferences storage(Context context) {
        return context.getSharedPreferences("release_alerts", Context.MODE_PRIVATE);
    }

    private static JSONArray stored(Context context) {
        try {
            return new JSONArray(storage(context).getString("events", "[]"));
        } catch (JSONException error) {
            return new JSONArray();
        }
    }

    private static PendingIntent pending(Context context, String id) {
        Intent intent = new Intent(context, ReleaseAlertReceiver.class).setAction(ACTION)
                .setData(Uri.fromParts("moven-release", id, null));
        return PendingIntent.getBroadcast(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static synchronized void replace(Context context, JSONArray events) {
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        JSONArray previous = stored(context);
        if (alarm != null) {
            for (int i = 0; i < previous.length(); i++) {
                JSONObject event = previous.optJSONObject(i);
                if (event != null) alarm.cancel(pending(context, event.optString("id")));
            }
        }
        SharedPreferences preferences = storage(context);
        SharedPreferences.Editor editor = preferences.edit().putString("events", events.toString());
        long cutoff = System.currentTimeMillis() - 35L * 24 * 60 * 60 * 1000;
        for (Map.Entry<String, ?> mark : preferences.getAll().entrySet()) {
            if (mark.getKey().startsWith("delivered:") && mark.getValue() instanceof Long
                    && (Long) mark.getValue() < cutoff) editor.remove(mark.getKey());
        }
        editor.apply();
        schedule(context, events);
    }


    private static long calendarReminderWhen(
            String date, int daysBefore, String time,
            java.util.TimeZone zone) {

        if (date == null || time == null ||
                !date.matches("\\d{4}-\\d{2}-\\d{2}") ||
                !time.matches("([01]\\d|2[0-3]):[0-5]\\d") ||
                (daysBefore != 0 && daysBefore != 1 && daysBefore != 7)) {
            return 0L;
        }

        try {
            String[] d = date.split("-");
            String[] t = time.split(":");

            int year = Integer.parseInt(d[0]);

            if (year < 1000 || year > 9999) return 0L;

            java.util.Calendar wall =
                new java.util.GregorianCalendar(
                    java.util.TimeZone.getTimeZone("UTC")
                );

            wall.clear();
            wall.setLenient(false);

            wall.set(
                year,
                Integer.parseInt(d[1]) - 1,
                Integer.parseInt(d[2]),
                Integer.parseInt(t[0]),
                Integer.parseInt(t[1]),
                0
            );

            wall.getTimeInMillis();

            wall.add(java.util.Calendar.DATE, -daysBefore);

            long local = wall.getTimeInMillis();

            java.util.Set<Integer> offsets =
                new java.util.HashSet<>();

            long day = 86400000L;

            for (int i = -2; i <= 2; i++) {
                offsets.add(zone.getOffset(local + i * day));
            }

            long result = Long.MAX_VALUE;

            for (int offset : offsets) {
                long candidate = local - offset;

                if (candidate + zone.getOffset(candidate) == local) {
                    result = Math.min(result, candidate);
                }
            }

            // Reject nonexistent local times.
            // For an ambiguous time use the earlier occurrence,
            // consistently with the JavaScript Date constructor.
            return result == Long.MAX_VALUE ? 0L : result;

        } catch (RuntimeException error) {
            return 0L;
        }
    }

    private static long localWhen(JSONObject event) {
        // V2 reminders use the explicitly calculated timestamp.
        // Never reconstruct a V2 reminder from a synthetic release hour.
        if (event.has("timeContract")) {
            if (event.optInt("timeContract", -1) != 2) {
                return 0L;
            }

            long timestamp = event.optLong("at", 0L);

            if (timestamp <= 0L) {
                return 0L;
            }

            JSONObject reminder = event.optJSONObject("reminder");

            if (reminder == null) return 0L;

            String mode = reminder.optString("mode");

            if ("date-relative".equals(mode)) {
                return calendarReminderWhen(
                    event.optString("date"),
                    reminder.optInt("daysBefore", -1),
                    reminder.optString("time"),
                    java.util.TimeZone.getDefault()
                );
            }

            if ("exact-relative".equals(mode)) {
                JSONObject metadata = event.optJSONObject("releaseMetadata");

                if (metadata == null ||
                        !metadata.optBoolean("verified", false) ||
                        !"exact".equals(metadata.optString("precision")) ||
                        !event.optString("date").equals(metadata.optString("date")) ||
                        metadata.optString("source").trim().isEmpty()) {
                    return 0L;
                }

                int minutes = reminder.optInt("minutesBefore", -1);

                if (minutes != 0 && minutes != 15 &&
                        minutes != 30 && minutes != 60 &&
                        minutes != 120 && minutes != 1440 &&
                        minutes != 10080) {
                    return 0L;
                }

                long premiere = metadata.optLong("at", 0L);

                if (premiere <= 0L ||
                        premiere - minutes * 60000L != timestamp) {
                    return 0L;
                }

                return timestamp;
            }

            return 0L;
        }

        // Compatibility path for existing legacy subscriptions.

        String date = event.optString("date");
        if (!date.matches("\\d{4}-\\d{2}-\\d{2}")) return event.optLong("at");
        String[] parts = date.split("-");
        Calendar local = Calendar.getInstance();
        local.clear();
        local.set(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]) - 1,
                Integer.parseInt(parts[2]), event.optInt("hour", 9), 0, 0);
        int lead = event.optInt("lead");
        local.add(Calendar.DATE, -(lead / 1440));
        local.add(Calendar.MINUTE, -(lead % 1440));
        return local.getTimeInMillis();
    }

    private static void schedule(Context context, JSONArray events) {
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        if (alarm == null || !canNotify(context)) return;
        for (int i = 0; i < events.length(); i++) {
            JSONObject event = events.optJSONObject(i);
            if (event == null) continue;
            String id = event.optString("id");
            long at = localWhen(event);
            if (isReleaseId(id) && at > System.currentTimeMillis()
                    && !storage(context).contains("delivered:" + id)) {
                PendingIntent action = pending(context, id);
                if (canSchedulePrecisely(context)) {
                    try {
                        alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, action);
                        continue;
                    } catch (SecurityException ignored) {
                        // Permission may have been revoked since the capability check.
                    }
                }
                alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, action);
            }
        }
    }

    static void notify(Context context, String id, String title, String text) {
        if (!canNotify(context)) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Moven",
                    NotificationManager.IMPORTANCE_DEFAULT));
        }
        Intent launch = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (isReleaseId(id)) {
            launch.setAction(OPEN_RELEASE)
                    .setData(Uri.fromParts("moven-alert", id, null));
        }
        PendingIntent open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE);
        manager.notify(id, 0, new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_moven)
                .setContentTitle(title)
                .setContentText(text)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build());
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) ||
                Intent.ACTION_TIMEZONE_CHANGED.equals(intent.getAction()) ||
                "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED"
                        .equals(intent.getAction())) {
            replace(context, stored(context));
            return;
        }
        if (!ACTION.equals(intent.getAction()) || intent.getData() == null) return;
        String id = intent.getData().getSchemeSpecificPart();
        JSONArray events = stored(context);
        for (int i = 0; i < events.length(); i++) {
            JSONObject event = events.optJSONObject(i);
            if (event != null && id.equals(event.optString("id"))) {
                SharedPreferences preferences = storage(context);
                String delivered = "delivered:" + id;
                long now = System.currentTimeMillis();
                long at = localWhen(event);
                if (isReleaseId(id) && at > 0L && at <= now &&
                        canNotify(context) && !preferences.contains(delivered)) {
                    notify(context, id, event.optString("title"), event.optString("body"));
                    preferences.edit().putLong(delivered, now).apply();
                }
                return;
            }
        }
    }
}
