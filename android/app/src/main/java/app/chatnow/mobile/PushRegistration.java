package app.chatnow.mobile;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.CookieManager;
import com.google.firebase.messaging.FirebaseMessaging;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

final class PushRegistration {
    static final String CHANNEL = "chatnow_messages";
    private static final String ROOT = "https://chatnow-in.netlify.app";
    private static final ExecutorService SERIAL = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    private static volatile String lastCookie = "", lastToken = "";
    private static volatile long lastSync = 0, nextRetry = 0;
    private static volatile boolean lastEnabled = false;
    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("chatnow_push", Context.MODE_PRIVATE);
    }
    static void createChannel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "ChatNow messages", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Notifications for new private messages");
        channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }
    static boolean enabled(Context context) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }
    static void tokenChanged(Context context, String token) {
        Context app=context.getApplicationContext();
        prefs(app).edit().putString("token",token).apply();
        nextRetry=0;
        sync(app);
    }
    static void sync(Context context) {
        Context app = context.getApplicationContext();
        boolean allowed = enabled(app);
        if (System.currentTimeMillis() < nextRetry || !RUNNING.compareAndSet(false,true)) return;
        if (allowed) {
            FirebaseMessaging.getInstance().setAutoInitEnabled(true);
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) {
                    String token=task.getResult();
                    prefs(app).edit().putString("token",token).apply();
                    enqueue(app, token, true);
                } else { nextRetry=System.currentTimeMillis()+30000; RUNNING.set(false); }
            });
        } else {
            FirebaseMessaging.getInstance().setAutoInitEnabled(false);
            enqueue(app,prefs(app).getString("token",""),false);
        }
    }
    private static void enqueue(Context app, String token, boolean enabled) {
        SERIAL.execute(() -> {
            try {
                // Never persist the HttpOnly login cookie outside WebView. Obtain it only for this same-origin registration.
                String cookie=CookieManager.getInstance().getCookie(ROOT+"/");
                if (cookie==null || !cookie.matches("(?s).*\\bchat_session=[a-f0-9]{64}(?:;|$).*") || token.isEmpty()) {
                    lastCookie=""; lastToken=""; return;
                }
                long now=System.currentTimeMillis();
                if (cookie.equals(lastCookie) && token.equals(lastToken) && enabled==lastEnabled && now-lastSync<86400000) return;
                HttpsURLConnection connection=(HttpsURLConnection)new URL(ROOT+(enabled?"/api/push-device":"/api/push-device/remove")).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Origin",ROOT);
                connection.setRequestProperty("Cookie",cookie);
                connection.setRequestProperty("Content-Type","application/json");
                connection.setDoOutput(true);
                byte[] payload=new JSONObject().put("token",token).toString().getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(payload.length);
                try {
                    try(java.io.OutputStream stream=connection.getOutputStream()) { stream.write(payload); }
                    int status=connection.getResponseCode();
                    if(status==200){
                        lastCookie=cookie; lastToken=token; lastEnabled=enabled; lastSync=now; nextRetry=0;
                    }else nextRetry=now+(status==401?10000:30000);
                } finally { connection.disconnect(); }
            } catch(Exception ignored) { nextRetry=System.currentTimeMillis()+30000; }
            finally { RUNNING.set(false); }
        });
    }
}
