package app.chatnow.mobile;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class ChatNowMessagingService extends FirebaseMessagingService {
    @Override public void onNewToken(String token) {
        PushRegistration.createChannel(this);
        PushRegistration.tokenChanged(this,token);
    }
    @Override public void onMessageReceived(RemoteMessage message) {
        PushRegistration.createChannel(this);
        if (!PushRegistration.enabled(this)) return;
        // Background notification payloads are shown by FCM; foreground ones use this channel.
        RemoteMessage.Notification remote=message.getNotification();
        if(remote==null) return;
        Intent intent=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap=PendingIntent.getActivity(this,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification notification=new Notification.Builder(this,PushRegistration.CHANNEL)
            .setSmallIcon(R.drawable.ic_notification).setContentTitle("ChatNow")
            .setContentText(remote.getBody()==null?"You have a new message":remote.getBody())
            .setContentIntent(tap).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).build();
        getSystemService(NotificationManager.class).notify((int)(System.currentTimeMillis() & 0x7fffffff),notification);
    }
}
