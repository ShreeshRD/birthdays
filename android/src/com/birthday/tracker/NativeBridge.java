package com.birthday.tracker;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.JavascriptInterface;

public final class NativeBridge {
    private final MainActivity activity;
    NativeBridge(MainActivity activity) { this.activity = activity; }
    @JavascriptInterface public void updateBirthdays(String json) { BirthdayData.saveBirthdays(activity, json); }
    @JavascriptInterface public String getReminderSettings() { return BirthdayData.settings(activity).toString(); }
    @JavascriptInterface public void saveReminderSettings(boolean enabled, String time, int days) {
        BirthdayData.saveSettings(activity, enabled, time, days);
        if (enabled && Build.VERSION.SDK_INT >= 33 && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            activity.runOnUiThread(new NotificationPermissionRequest(activity));
        }
    }
}
