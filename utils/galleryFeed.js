import mongoose from "mongoose";

// Keyset traversal uses the built-in _id index, not offset scans or counts.
// Join only the candidate's parent; never transfer every private folder ID.
export function galleryPipeline(cursor, limit) {
  const match = { visibility: { $ne: "private" } };
  if (cursor !== "start") match._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  return [
    { $match: match },
    { $sort: { _id: -1 } },
    { $lookup: {
      from: "folders", localField: "folderId", foreignField: "_id",
      pipeline: [{ $match: { visibility: "private" } }, { $project: { _id: 1 } }],
      as: "privateParent",
    } },
    { $match: { "privateParent.0": { $exists: false } } },
    { $limit: limit + 1 },
    { $unset: ["privateParent", "manageKeyHash"] },
  ];
}

export function validGalleryCursor(cursor) {
  return typeof cursor === "string" && (cursor === "start" || /^[0-9a-f]{24}$/i.test(cursor));
}
