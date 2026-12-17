# Capacitor core & plugins reflection retention for R8 release minification
-keep class com.getcapacitor.** { *; }
-keep class ee.forgr.capacitor_updater.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class com.mijing.app.** { *; }
-keepattributes *Annotation*,Signature,SourceFile,LineNumberTable
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
