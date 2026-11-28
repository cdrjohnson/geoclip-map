# Dropbox setup (one time, about 3 minutes)

GeoClip Map keeps your videos and photos in **your own Dropbox**, inside an *app folder* that only GeoClip Map can see.
It signs in with your own Dropbox app ("App key"), so no keys or passwords are built into the program and nothing goes through anyone else's server.

## 1. Create the Dropbox app

1. Go to <https://www.dropbox.com/developers/apps> and sign in.
2. Click **Create app**.
3. Choose **Scoped access**.
4. Choose **App folder** (not *Full Dropbox*).
5. Name it, for example `GeoClip Map Chris`. The folder will appear in your Dropbox as **Apps › GeoClip Map Chris**.
6. Click **Create app**.

## 2. Permissions

Open the **Permissions** tab, tick these and click **Submit**:

| Scope | Why |
|---|---|
| `account_info.read` | show which account is connected |
| `files.metadata.read` | find files in the app folder |
| `files.metadata.write` | move/rename inside the app folder |
| `files.content.read` | stream videos (temporary links), thumbnails, read the library |
| `files.content.write` | upload videos, photos, saved frames and the library file |

> Set the permissions **before** connecting. If you change them later, disconnect and connect again in GeoClip Map.

## 3. OAuth settings

On the **Settings** tab, under **OAuth 2**:

- **Allow public clients (Implicit Grant & PKCE):** set to **Allow**.
- **Redirect URIs:** add exactly `http://127.0.0.1:53682/` and click **Add**.

## 4. Connect GeoClip Map

1. Copy the **App key** from the Settings tab. Do **not** copy the App secret; GeoClip Map doesn't use it.
2. In GeoClip Map, click **Settings** (gear, top right) or the **Connect Dropbox** button.
3. Paste the App key and click **Connect**.
4. Your browser opens Dropbox. Click **Allow**. The page says "Dropbox is connected" and you can close it.

GeoClip Map now shows **Dropbox connected** in the top bar.

## What goes where

```
Dropbox/Apps/<your app name>/
  videos/            original video files
  photos/            imported photos
  photos/frames/     frames saved from videos ("Save frame")
  tracks/<id>.json   GPS track for each video
  library.json       titles, dates, types, time offsets, photo positions
```

- Large videos upload in 16 MB chunks through Dropbox upload sessions, up to **350 GB per file**. Uploads continue where they stopped if the app is closed or the network drops (sessions last 7 days).
- Existing files are never overwritten. A second file with the same name gets ` (1)` added.
- Removing a clip from the library does **not** delete it from Dropbox.

## Notes

- Port 53682 must be free on your PC while you connect. If Windows reports the port is busy, close the other program and try again.
- Dropbox apps start in *development* status, which allows the owner plus up to 500 users to connect. That is plenty for personal use.
- To disconnect, open Settings and click **Disconnect**. You can also revoke access at <https://www.dropbox.com/account/connected_apps>.
