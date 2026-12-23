# MAGG IPTV - Fire TV Stick / Android TV

Versión nativa de **MAGG IPTV** preparada para **Amazon Fire TV Stick** y **Android TV**, con reproductor por hardware (`Media3 ExoPlayer`), proxy local embebido (`127.0.0.1:48420`) y control remoto completo.

## Instalación en Fire TV con Downloader

1. En el Fire TV ve a **Configuración → Mi Fire TV → Acerca de**, presiona **OK 7 veces** sobre el nombre de tu Fire TV y luego en **Opciones para desarrolladores → Instalar aplicaciones desconocidas** activa **Downloader**.
2. Usa el enlace directo del APK (el repositorio debe estar en **Public** para que Downloader pueda descargarlo sin iniciar sesión):
   ```
   https://raw.githubusercontent.com/luisgudinhoc-bit/MAGGPIPTV4fire/main/MAGGIPTV.apk
   ```
3. (Opcional) Pega ese enlace en `https://go.aftvnews.com/` para generar un código numérico corto para **Downloader**.

## Compilación desde código fuente

Requiere JDK 17, Android SDK 34 y Gradle 8.11.1.
Para firmar la versión `release`, coloca `keystore.properties` y tu archivo `.jks` en la raíz del proyecto (excluidos de Git por `.gitignore`).
