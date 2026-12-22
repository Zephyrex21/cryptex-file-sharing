import Folder from "../models/Folder.js";

// The folder a file sits in, with just the fields the access rules need. One small
// indexed lookup, and only for files that actually belong to a folder.
const PARENT_FIELDS = "visibility shareToken tokenExpiresAt encrypted manageKeyHash";
export const loadParentFolder = async (file) => (file?.folderId ? Folder.findById(file.folderId, PARENT_FIELDS) : null);

