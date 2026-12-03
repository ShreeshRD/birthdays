package com.birthday.tracker;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Calendar;

public class ReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent intent) {
        if ("reminder".equals(intent.getAction()) && BirthdayData.settings(c).optBoolean("enabled")) notifyBirthdays(c);
        BirthdayWidget.updateAll(c);
        BirthdayData.schedule(c);
    }
    private void notifyBirthdays(Context c) {
        int lead = BirthdayData.settings(c).optInt("days", 1);
        Calendar today = BirthdayData.today();
        JSONArray items = BirthdayData.birthdays(c);
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || !BirthdayData.isBirthday(item)) continue;
            Calendar next = BirthdayData.occurrence(item.optString("date"), today);
            if (next != null && BirthdayData.daysBetween(today, next) == lead) {
                if (names.length() > 0) names.append(", ");
                names.append(item.optString("name", "Birthday"));
            }
        }
        if (names.length() == 0) return;
        NotificationManager manager = (NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(new NotificationChannel("birthdays", "Birthday reminders", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String message = names + (lead == 0 ? " today" : lead == 1 ? " tomorrow" : " in " + lead + " days");
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, "birthdays") : new Notification.Builder(c);
        builder.setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Birthday reminder").setContentText(message).setStyle(new Notification.BigTextStyle().bigText(message)).setContentIntent(pi).setAutoCancel(true);
        try { manager.notify(1, builder.build()); } catch (SecurityException ignored) { }
    }
}
