package com.birthday.tracker;
import android.Manifest;
final class NotificationPermissionRequest implements Runnable {
    private final MainActivity activity;
    NotificationPermissionRequest(MainActivity activity) { this.activity = activity; }
    @Override public void run() { activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 100); }
}
