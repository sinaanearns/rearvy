# Folder-backed projects

Rearvy Desktop can associate a chat with a local folder and show that chat beneath the matching Project in the sidebar.

## User flow

1. The user explicitly selects a local folder from the chat workspace control.
2. Rearvy reuses a Project already bound to that folder.
3. If no binding exists, Rearvy may adopt one uniquely named, unbound Project.
4. Otherwise, Rearvy creates a Project named after the selected folder.
5. The current chat is linked to the resolved Project and appears beneath it in the sidebar.

Canceling the folder picker does not create or modify a Project. Loading a previously selected desktop scope also does not create a Project; Project resolution happens only after an explicit folder selection.

## Matching and privacy

Folder bindings use a deterministic, user-scoped fingerprint of the normalized absolute path. The absolute path is used to derive the binding but is not stored in Firestore. Project records store only the fingerprint, the display folder name, and the `local_folder` source marker.

Exact folder fingerprints take priority over name matching. Rearvy adopts a name match only when exactly one active, unbound Project has that name, which avoids guessing between duplicate Projects.

## Desktop folder activation

Electron stores an account-scoped Project-to-folder map locally in Rearvy's app-data directory. This local map is the only persistent location that contains the absolute folder path.

When a Project chat opens, Electron activates that Project's approved folder before local tools run. If the Project has no local binding, Rearvy clears the previous workspace scope instead of inheriting another Project's folder. The chat then shows `Work in a Folder`, allowing the user to approve the correct folder once.

Changing the folder from a chat updates both the cloud Project association and the local Electron binding. Switching between Project chats subsequently restores each Project's folder automatically.

## Chat behavior

Existing chats are updated immediately. New, unsaved chats retain the resolved Project through their first message and then open on the Project chat route. Chats that reference an unavailable Project remain visible in the general chat list instead of disappearing.
