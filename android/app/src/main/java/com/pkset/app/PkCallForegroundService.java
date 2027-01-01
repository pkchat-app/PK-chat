package com.pkset.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import com.pkset.app.R;
/**
 * Android 8 through Android 16+ compliant Foreground Service for active PK Chat
 * voice calls, video calls, and PK Live Class audio/camera sessions.
 * Uses explicit Foreground Service types (phoneCall | microphone | camera) on Android 14+.
 */
public class PkCallForegroundService extends Service {
    public static final String CHANNEL_ID = "pkchat_active_call_fgs";
    private static final int NOTIFICATION_ID = 41009;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null && intent.getStringExtra("title") != null
                ? intent.getStringExtra("title")
                : "PK Chat Call Active";
        String body = intent != null && intent.getStringExtra("body") != null
                ? intent.getStringExtra("body")
                : "Tap to return to your ongoing PK Chat call.";
        boolean includeCamera = intent != null && intent.getBooleanExtra("isVideo", false);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, launchIntent, pendingFlags);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(contentIntent)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            int fgsTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
                    | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            if (includeCamera) {
                fgsTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            }
            startForeground(NOTIFICATION_ID, notification, fgsTypes);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int fgsTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            if (includeCamera) {
                fgsTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            }
            startForeground(NOTIFICATION_ID, notification, fgsTypes);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        return START_NOT_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        "PK Chat Ongoing Calls",
                        NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Keeps voice and video calls connected when PK Chat is in the background.");
                manager.createNotificationChannel(channel);
            }
        }
    }
}
