package dev.codebuddy.pocket;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * 把自动更新下载到缓存目录的 APK 以 content:// 暴露给系统安装器。
 * 不引入 androidx，所以不用 FileProvider，自己实现一个只读的 ContentProvider。
 */
public class ApkProvider extends ContentProvider {

    public static final String APK_NAME = "AgentDock-update.apk";

    private File apkFile() {
        return new File(new File(getContext().getCacheDir(), "updates"), APK_NAME);
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!isUpdateUri(uri) || !apkFile().isFile()) throw new FileNotFoundException("update apk not found");
        return ParcelFileDescriptor.open(apkFile(), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private static boolean isUpdateUri(Uri uri) {
        return uri != null
                && uri.getPathSegments() != null
                && uri.getPathSegments().size() == 1
                && APK_NAME.equals(uri.getPathSegments().get(0));
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File file = apkFile();
        String[] columns = projection != null
                ? projection
                : new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        if (!isUpdateUri(uri) || !file.isFile()) return cursor;
        Object[] row = new Object[columns.length];
        for (int index = 0; index < columns.length; index += 1) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[index])) {
                row[index] = APK_NAME;
            } else if (OpenableColumns.SIZE.equals(columns[index])) {
                row[index] = file.length();
            } else {
                row[index] = null;
            }
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
