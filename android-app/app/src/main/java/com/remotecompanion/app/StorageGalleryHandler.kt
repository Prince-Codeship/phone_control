package com.remotecompanion.app

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

object StorageGalleryHandler {

    private const val MAX_TRANSFER_BYTES = 8 * 1024 * 1024 // 8 MB safe limit for Base64 + E2EE RAM budget

    fun listFiles(requestedPath: String?): JSONObject {
        val baseDir = Environment.getExternalStorageDirectory()
        val target = if (requestedPath.isNullOrBlank()) baseDir else File(requestedPath)

        if (!target.exists() || !target.isDirectory) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Directory not accessible: ${target.absolutePath}")
            }
        }

        val entries = JSONArray()
        val children = target.listFiles()?.sortedWith(
            compareBy<File>({ !it.isDirectory }, { it.name.lowercase() })
        ) ?: emptyList()

        for (file in children) {
            entries.put(
                JSONObject().apply {
                    put("name", file.name)
                    put("path", file.absolutePath)
                    put("isDirectory", file.isDirectory)
                    put("size", if (file.isDirectory) 0L else file.length())
                    put("lastModified", file.lastModified())
                }
            )
        }

        return JSONObject().apply {
            put("type", "files_list")
            put("path", target.absolutePath)
            put("entries", entries)
        }
    }

    fun readFile(filePath: String): JSONObject {
        val file = File(filePath)
        if (!file.exists() || !file.isFile) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "File not found: $filePath")
            }
        }
        if (file.length() > MAX_TRANSFER_BYTES) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "File exceeds 20 MB transfer limit")
            }
        }

        return try {
            val bytes = file.readBytes()
            val ext = file.extension.lowercase()
            val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                ?: "application/octet-stream"

            JSONObject().apply {
                put("type", "file_data")
                put("path", file.absolutePath)
                put("name", file.name)
                put("mimeType", mime)
                put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            }
        } catch (_: OutOfMemoryError) {
            error("File too large for available memory")
        }
    }

    fun writeFile(dirPath: String, name: String, dataBase64: String): JSONObject {
        val dir = File(dirPath)
        if (!dir.exists() || !dir.isDirectory) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Target directory not writable: $dirPath")
            }
        }
        val safeName = File(name).name
        val dest = File(dir, safeName)
        val bytes = Base64.decode(dataBase64, Base64.DEFAULT)
        dest.writeBytes(bytes)

        return JSONObject().apply {
            put("type", "upload_ack")
            put("path", dest.absolutePath)
            put("ok", true)
        }
    }

    fun listGallery(context: Context, limit: Int = 300): JSONObject {
        val items = JSONArray()
        val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
        } else {
            MediaStore.Files.getContentUri("external")
        }

        val projection = arrayOf(
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.DISPLAY_NAME,
            MediaStore.Files.FileColumns.MIME_TYPE,
            MediaStore.Files.FileColumns.SIZE,
            MediaStore.Files.FileColumns.DATE_ADDED,
            MediaStore.Files.FileColumns.MEDIA_TYPE
        )

        val selection = "${MediaStore.Files.FileColumns.MEDIA_TYPE}=? OR ${MediaStore.Files.FileColumns.MEDIA_TYPE}=?"
        val selectionArgs = arrayOf(
            MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString(),
            MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString()
        )
        val sortOrder = "${MediaStore.Files.FileColumns.DATE_ADDED} DESC"

        context.contentResolver.query(collection, projection, selection, selectionArgs, sortOrder)?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.DISPLAY_NAME)
            val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MIME_TYPE)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.SIZE)
            val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.DATE_ADDED)
            val typeCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)

            var count = 0
            while (cursor.moveToNext() && count < limit) {
                val id = cursor.getLong(idCol)
                val mediaType = cursor.getInt(typeCol)
                val isVideo = mediaType == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO

                items.put(
                    JSONObject().apply {
                        put("id", id.toString())
                        put("name", cursor.getString(nameCol) ?: "media_$id")
                        put("mimeType", cursor.getString(mimeCol) ?: if (isVideo) "video/mp4" else "image/jpeg")
                        put("size", cursor.getLong(sizeCol))
                        put("dateAdded", cursor.getLong(dateCol) * 1000L)
                        put("isVideo", isVideo)
                    }
                )
                count++
            }
        }

        return JSONObject().apply {
            put("type", "gallery_list")
            put("items", items)
        }
    }

    fun getMediaThumbnail(context: Context, idStr: String): JSONObject {
        val id = idStr.toLongOrNull() ?: return error("Invalid media id")
        val uri = findMediaUri(context, id) ?: return error("Media not found")
        val bitmap: Bitmap = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            context.contentResolver.loadThumbnail(uri, Size(200, 200), null)
        } else {
            @Suppress("DEPRECATION")
            MediaStore.Images.Thumbnails.getThumbnail(
                context.contentResolver,
                id,
                MediaStore.Images.Thumbnails.MINI_KIND,
                null
            ) ?: return error("Thumbnail unavailable")
        }

        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 60, out)
        val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)

        return JSONObject().apply {
            put("type", "media_data")
            put("id", idStr)
            put("name", "thumb_$idStr.jpg")
            put("mimeType", "image/jpeg")
            put("kind", "thumb")
            put("dataBase64", b64)
        }
    }

    fun getMediaFull(context: Context, idStr: String): JSONObject {
        val id = idStr.toLongOrNull() ?: return error("Invalid media id")
        val uri = findMediaUri(context, id) ?: return error("Media not found")

        var name = "media_$idStr"
        var mime = "application/octet-stream"
        context.contentResolver.query(
            uri,
            arrayOf(MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.MIME_TYPE),
            null,
            null,
            null
        )?.use { c ->
            if (c.moveToFirst()) {
                name = c.getString(0) ?: name
                mime = c.getString(1) ?: mime
            }
        }

        val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
            ?: return error("Unable to open media stream")

        if (bytes.size > MAX_TRANSFER_BYTES) {
            return error("Media file exceeds 20 MB transfer limit")
        }

        return JSONObject().apply {
            put("type", "media_data")
            put("id", idStr)
            put("name", name)
            put("mimeType", mime)
            put("kind", "full")
            put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
    }

    private fun findMediaUri(context: Context, id: Long): Uri? {
        val imageUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
        if (uriExists(context, imageUri)) return imageUri
        val videoUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
        if (uriExists(context, videoUri)) return videoUri
        return null
    }

    private fun uriExists(context: Context, uri: Uri): Boolean {
        return try {
            context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns._ID), null, null, null)?.use {
                it.moveToFirst()
            } ?: false
        } catch (_: Exception) {
            false
        }
    }

    private fun error(msg: String) = JSONObject().apply {
        put("type", "error")
        put("message", msg)
    }
}
