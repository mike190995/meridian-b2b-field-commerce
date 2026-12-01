package com.senmizu.meridian;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

@CapacitorPlugin(name = "FolderPicker")
public class FolderPickerPlugin extends Plugin {

    private static final long MAX_SINGLE_FILE_BYTES = 12L * 1024L * 1024L;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleFolderPicked");
    }

    @ActivityCallback
    private void handleFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            cancelled.put("folderName", "");
            cancelled.put("totalMatchingFound", 0);
            cancelled.put("truncatedCount", 0);
            cancelled.put("files", new JSArray());
            call.resolve(cancelled);
            return;
        }

        final Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("No folder URI returned by Android document picker.");
            return;
        }

        try {
            getContext()
                .getContentResolver()
                .takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
            // Some transient providers do not allow persistable grants; immediate read still succeeds
        }

        final Set<String> acceptKinds = extractKinds(call.getArray("acceptKinds"));
        final boolean includeSubfolders = call.getBoolean("includeSubfolders", false);
        final int maxFiles = Math.min(24, Math.max(1, call.getInt("maxFiles", 24)));

        executor.execute(() -> {
            try {
                JSObject payload = readTreeFiles(treeUri, acceptKinds, includeSubfolders, maxFiles);
                call.resolve(payload);
            } catch (Exception ex) {
                call.reject("Unable to read folder contents: " + ex.getMessage(), ex);
            }
        });
    }

    private Set<String> extractKinds(JSArray arr) {
        Set<String> set = new HashSet<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try {
                    String val = arr.getString(i);
                    if (val != null && !val.trim().isEmpty()) {
                        set.add(val.trim().toLowerCase(Locale.US));
                    }
                } catch (JSONException ignored) {}
            }
        }
        if (set.isEmpty()) {
            set.add("image");
        }
        return set;
    }

    private JSObject readTreeFiles(
        Uri treeUri,
        Set<String> acceptKinds,
        boolean includeSubfolders,
        int maxFiles
    ) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
        String folderName = queryDisplayName(resolver, DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId));
        if (folderName.isEmpty()) {
            folderName = "Device Folder";
        }

        ArrayDeque<String> queue = new ArrayDeque<>();
        Set<String> visitedDirs = new HashSet<>();
        queue.add(rootDocId);

        int maxDirs = includeSubfolders ? 10 : 1;
        int totalMatchingFound = 0;
        JSArray filesArray = new JSArray();

        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE
        };

        while (!queue.isEmpty() && visitedDirs.size() < maxDirs) {
            String dirId = queue.poll();
            if (dirId == null || visitedDirs.contains(dirId)) continue;
            visitedDirs.add(dirId);

            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, dirId);
            try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
                if (cursor == null) continue;
                while (cursor.moveToNext()) {
                    String docId = cursor.getString(0);
                    String name = cursor.getString(1);
                    String mime = cursor.getString(2);
                    long size = cursor.isNull(3) ? 0L : cursor.getLong(3);

                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        if (includeSubfolders && docId != null && !visitedDirs.contains(docId)) {
                            queue.add(docId);
                        }
                        continue;
                    }

                    String inferredMime = inferMime(mime, name);
                    if (!matchesAcceptedKind(acceptKinds, inferredMime, name)) {
                        continue;
                    }

                    totalMatchingFound++;
                    if (filesArray.length() >= maxFiles) {
                        continue;
                    }
                    if (size > MAX_SINGLE_FILE_BYTES) {
                        continue;
                    }

                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    byte[] bytes = readUriBytes(resolver, docUri);
                    if (bytes == null || bytes.length == 0 || bytes.length > MAX_SINGLE_FILE_BYTES) {
                        continue;
                    }

                    JSObject fileObj = new JSObject();
                    fileObj.put("name", name != null ? name : ("file-" + (filesArray.length() + 1)));
                    fileObj.put("mimeType", inferredMime);
                    fileObj.put("sizeBytes", bytes.length);
                    fileObj.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    filesArray.put(fileObj);
                }
            }
        }

        JSObject out = new JSObject();
        out.put("cancelled", false);
        out.put("folderName", folderName);
        out.put("totalMatchingFound", totalMatchingFound);
        out.put("truncatedCount", Math.max(0, totalMatchingFound - filesArray.length()));
        out.put("files", filesArray);
        return out;
    }

    private String queryDisplayName(ContentResolver resolver, Uri docUri) {
        String[] proj = new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME };
        try (Cursor cursor = resolver.query(docUri, proj, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String val = cursor.getString(0);
                return val != null ? val : "";
            }
        } catch (Exception ignored) {}
        return "";
    }

    private byte[] readUriBytes(ContentResolver resolver, Uri uri) {
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            long total = 0;
            int read;
            while ((read = is.read(buf)) != -1) {
                total += read;
                if (total > MAX_SINGLE_FILE_BYTES) {
                    return null;
                }
                out.write(buf, 0, read);
            }
            return out.toByteArray();
        } catch (Exception ex) {
            return null;
        }
    }

    private boolean matchesAcceptedKind(Set<String> acceptKinds, String mime, String name) {
        String m = mime != null ? mime.toLowerCase(Locale.US) : "";
        String lower = name != null ? name.toLowerCase(Locale.US) : "";
        if (acceptKinds.contains("image") && (m.startsWith("image/") || isImageName(lower))) return true;
        if (acceptKinds.contains("pdf") && ("application/pdf".equals(m) || lower.endsWith(".pdf"))) return true;
        if (acceptKinds.contains("audio") && (m.startsWith("audio/") || isAudioName(lower))) return true;
        if (acceptKinds.contains("text") && (m.startsWith("text/") || lower.endsWith(".txt") || lower.endsWith(".csv") || lower.endsWith(".tsv"))) return true;
        return false;
    }

    private boolean isImageName(String lower) {
        return (
            lower.endsWith(".jpg") ||
            lower.endsWith(".jpeg") ||
            lower.endsWith(".png") ||
            lower.endsWith(".webp") ||
            lower.endsWith(".gif") ||
            lower.endsWith(".heic") ||
            lower.endsWith(".heif") ||
            lower.endsWith(".bmp")
        );
    }

    private boolean isAudioName(String lower) {
        return (
            lower.endsWith(".ogg") ||
            lower.endsWith(".mp3") ||
            lower.endsWith(".wav") ||
            lower.endsWith(".m4a") ||
            lower.endsWith(".webm") ||
            lower.endsWith(".aac") ||
            lower.endsWith(".opus")
        );
    }

    private String inferMime(String rawMime, String name) {
        String clean = rawMime != null ? rawMime.trim().toLowerCase(Locale.US) : "";
        if (!clean.isEmpty() && !"application/octet-stream".equals(clean)) {
            return clean;
        }
        String lower = name != null ? name.toLowerCase(Locale.US) : "";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".heic")) return "image/heic";
        if (isImageName(lower)) return "image/jpeg";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".ogg") || lower.endsWith(".opus")) return "audio/ogg";
        if (lower.endsWith(".webm")) return "audio/webm";
        if (lower.endsWith(".csv")) return "text/csv";
        if (lower.endsWith(".txt") || lower.endsWith(".tsv")) return "text/plain";
        return clean.isEmpty() ? "application/octet-stream" : clean;
    }
}
