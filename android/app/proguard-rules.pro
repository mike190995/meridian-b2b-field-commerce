# Add project specific ProGuard / R8 rules here.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Preserve Capacitor WebView JS bridge & annotated plugin methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep class com.senmizu.meridian.MainActivity { *; }
