package bar.sidequest.voxelpest;

import android.os.Build;
import android.os.Bundle;
import android.view.RoundedCorner;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

// The viewer fills the whole screen: no status or navigation bar (a swipe from the edge shows them for a moment), and
// the screen stays on while the map is in front. The screen's rounded corners go to the page as --corner (style.css):
// the WebView's safe-area insets only cover the camera's cutout, and the corners cut off the text beside them.
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                corners(webView);
            }
        });
    }

    // how far in from each edge a rectangle's corner clears the screen's rounded corner: r (1 - sin 45°), in CSS px
    private void corners(WebView webView) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
        WindowInsets insets = getWindow().getDecorView().getRootWindowInsets();
        if (insets == null) return;
        int r = 0;
        int[] at = { RoundedCorner.POSITION_TOP_LEFT, RoundedCorner.POSITION_TOP_RIGHT,
            RoundedCorner.POSITION_BOTTOM_RIGHT, RoundedCorner.POSITION_BOTTOM_LEFT };
        for (int p : at) {
            RoundedCorner c = insets.getRoundedCorner(p);
            if (c != null) r = Math.max(r, c.getRadius());
        }
        if (r == 0) return;
        float css = r * (1f - (float) Math.sqrt(0.5)) / getResources().getDisplayMetrics().density;
        webView.evaluateJavascript(
            "document.documentElement.style.setProperty('--corner', '" + Math.round(css) + "px')", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    private void immersive() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }
}
