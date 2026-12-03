package com.birthday.tracker;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Calendar;

public class BirthdayWidget extends AppWidgetProvider {
    private static int resource(Context c, String type, String name) { return c.getResources().getIdentifier(name, type, c.getPackageName()); }
    static void updateAll(Context c) {
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        for (int id : manager.getAppWidgetIds(new ComponentName(c, BirthdayWidget.class))) update(c, manager, id);
    }
    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) { for (int id : ids) update(c, manager, id); BirthdayData.schedule(c); }
    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager manager, int id, Bundle options) { update(c, manager, id); }
    private static void update(Context c, AppWidgetManager manager, int id) {
        Calendar today = BirthdayData.today();
        JSONArray items = BirthdayData.birthdays(c);
        int best = Integer.MAX_VALUE; String name = "";
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || !BirthdayData.isBirthday(item)) continue;
            Calendar next = BirthdayData.occurrence(item.optString("date"), today);
            if (next == null) continue;
            int days = BirthdayData.daysBetween(today, next);
            String candidate = item.optString("name", "").trim();
            if (!candidate.isEmpty() && (days < best || (days == best && candidate.compareToIgnoreCase(name) < 0))) { best = days; name = candidate; }
        }
        RemoteViews views = new RemoteViews(c.getPackageName(), resource(c, "layout", "birthday_widget"));
        if (best == Integer.MAX_VALUE) { views.setTextViewText(resource(c, "id", "widget_name"), "Open Birthdays"); views.setTextViewText(resource(c, "id", "widget_days"), "No birthdays saved"); }
        else {
            String first = name.split("\\s+")[0];
            int width = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 110);
            views.setTextViewText(resource(c, "id", "widget_name"), width < 150 ? first.substring(0, first.offsetByCodePoints(0, 1)) : first);
            views.setTextViewText(resource(c, "id", "widget_days"), best == 0 ? "Today!" : best == 1 ? "Tomorrow" : "In " + best + " days");
        }
        Intent open = new Intent(c, MainActivity.class);
        views.setOnClickPendingIntent(resource(c, "id", "widget_title"), PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        views.setOnClickPendingIntent(resource(c, "id", "widget_name"), PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        manager.updateAppWidget(id, views);
    }
}
