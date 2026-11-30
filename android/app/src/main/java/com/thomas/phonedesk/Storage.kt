package com.thomas.phonedesk

import android.os.Build
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Lets the paired PC browse this phone's storage and copy files from it. Needs "All files access". */
object Storage {
    fun allowed(): Boolean = Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()

    private fun root(): File = Environment.getExternalStorageDirectory().canonicalFile

    /** A path inside the phone's shared storage, or null if it tries to leave it (for example with "..").  */
    private fun resolve(rel: String): File? {
        val r = root()
        val f = File(r, rel.trimStart('/')).canonicalFile
        return if (f == r || f.path.startsWith(r.path + File.separator)) f else null
    }

    fun list(o: JSONObject) {
        val id = o.optInt("id")
        val rel = o.optString("path", "")
        Thread {
            if (!allowed()) {
                Link.send(Link.msg("fs-list", "id" to id, "error" to "access"))
                Link.send(Link.msg("need", "what" to "storage"))
                return@Thread
            }
            val dir = resolve(rel)
            val files = if (dir != null && dir.isDirectory) dir.listFiles() else null
            if (files == null) {
                Link.send(Link.msg("fs-list", "id" to id, "error" to "That folder can't be opened."))
                return@Thread
            }
            val arr = JSONArray()
            files.sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase() })).take(3000).forEach { f ->
                arr.put(JSONObject().put("n", f.name).put("d", f.isDirectory).put("s", if (f.isFile) f.length() else 0L).put("m", f.lastModified()))
            }
            val shown = if (dir == root()) "" else dir!!.path.removePrefix(root().path).trimStart('/')
            Link.send(Link.msg("fs-list", "id" to id, "path" to shown, "entries" to arr))
        }.start()
    }

    fun get(o: JSONObject) {
        val id = o.optInt("id")
        val rel = o.optString("path", "")
        Thread {
            val f = if (allowed()) resolve(rel) else null
            if (f == null || !f.isFile) Link.send(Link.msg("fs-error", "req" to id, "error" to "That file can't be opened."))
            else LinkService.sendFile(f, id)
        }.start()
    }
}
