package com.birthday.tracker;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent intent) { BirthdayData.schedule(c); BirthdayWidget.updateAll(c); }
}
