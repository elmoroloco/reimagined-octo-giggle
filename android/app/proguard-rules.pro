# Reglas ProGuard para TutorIA Pantalla
-keepclassmembers class com.tutoria.pantalla.MainActivity$AndroidBridgeInterface {
    @android.webkit.JavascriptInterface <methods>;
}
