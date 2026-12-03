package com.birthday.tracker;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Calendar;
import java.util.TimeZone;

final class BirthdayData {
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("birthday_native", Context.MODE_PRIVATE); }
    static JSONObject settings(Context c) {
        JSONObject o = new JSONObject();
        try { o.put("enabled", prefs(c).getBoolean("enabled", false)); o.put("time", prefs(c).getString("time", "09:00")); o.put("days", prefs(c).getInt("days", 1)); } catch (Exception ignored) { }
        return o;
    }
    static void saveSettings(Context c, boolean enabled, String time, int days) {
        if (!time.matches("([01][0-9]|2[0-3]):[0-5][0-9]") || days < 0 || days > 365) return;
        prefs(c).edit().putBoolean("enabled", enabled).putString("time", time).putInt("days", days).apply();
        schedule(c);
    }
    static void saveBirthdays(Context c, String json) {
        try { new JSONArray(json); } catch (Exception e) { return; }
        prefs(c).edit().putString("birthdays", json).apply();
        BirthdayWidget.updateAll(c);
    }
    static JSONArray birthdays(Context c) {
        try { return new JSONArray(prefs(c).getString("birthdays", "[]")); } catch (Exception e) { return new JSONArray(); }
    }
    static boolean isBirthday(JSONObject item) { return "birthday".equals(item.optString("kind", "birthday")); }
    static Calendar occurrence(String date, Calendar today) {
        if (!date.matches("\\d{2}-\\d{2}")) return null;
        int month = Integer.parseInt(date.substring(0,2)), day = Integer.parseInt(date.substring(3));
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        Calendar result = (Calendar) today.clone();
        result.set(Calendar.MONTH, 0); result.set(Calendar.DAY_OF_MONTH, 1);
        result.set(Calendar.MONTH, month - 1); result.set(Calendar.DAY_OF_MONTH, day);
        if (result.before(today)) result.add(Calendar.YEAR, 1);
        return result;
    }
    static Calendar today() { Calendar c = Calendar.getInstance(); c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0); return c; }
    static int daysBetween(Calendar a, Calendar b) {
        Calendar x = Calendar.getInstance(TimeZone.getTimeZone("UTC")), y = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        x.clear(); y.clear(); x.set(a.get(Calendar.YEAR),a.get(Calendar.MONTH),a.get(Calendar.DAY_OF_MONTH)); y.set(b.get(Calendar.YEAR),b.get(Calendar.MONTH),b.get(Calendar.DAY_OF_MONTH));
        return (int)((y.getTimeInMillis()-x.getTimeInMillis())/86400000L);
    }
    static void schedule(Context c) {
        AlarmManager manager = (AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        scheduleOne(c, manager, 1, "reminder", prefs(c).getString("time", "09:00"));
        scheduleOne(c, manager, 2, "widget", "00:05");
    }
    private static void scheduleOne(Context c, AlarmManager manager, int request, String action, String time) {
        Intent intent = new Intent(c, ReminderReceiver.class).setAction(action);
        PendingIntent pi = PendingIntent.getBroadcast(c, request, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, Integer.parseInt(time.substring(0,2))); next.set(Calendar.MINUTE, Integer.parseInt(time.substring(3,5))); next.set(Calendar.SECOND, 0); next.set(Calendar.MILLISECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) next.add(Calendar.DAY_OF_YEAR, 1);
        manager.set(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), pi);
    }
}
