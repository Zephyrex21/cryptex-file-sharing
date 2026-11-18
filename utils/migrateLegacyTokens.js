// One-off data fix: very old documents were created before share tokens existed and
// have none. This used to run inside GET /api/files and GET /api/folders — i.e. every
// gallery view could trigger database WRITES (and a failed write turned a read into a
// 500). It now runs once, in the background, when the server starts; the read
// endpoints are pure reads.
import { generateToken } from "./token.js";
import { withTokenRetry } from "./tokenRetry.js";

const MISSING = { $or: [{ shareToken: { $exists: false } }, { shareToken: null }, { shareToken: "" }] };

export const migrateLegacyTokens = async ({ File, Folder }) => {
  let assigned = 0;
  for (const Model of [File, Folder]) {
    const docs = await Model.find(MISSING, "_id").lean();
    for (const { _id } of docs) {
      // The filter repeats the "still has no token" condition so a concurrent
      // writer (or a second instance starting at the same time) is never overwritten.
      const res = await withTokenRetry(() =>
        Model.updateOne({ _id, ...MISSING }, { $set: { shareToken: generateToken() } }));
      assigned += res?.modifiedCount ?? 0;
    }
  }
  return assigned;
};
