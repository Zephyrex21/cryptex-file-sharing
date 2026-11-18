import mongoose from "mongoose";
import { generateToken } from "../utils/token.js";

// The owner's manage-key hash must never reach a client (see models/File.js).
const dropSecrets = (_doc, ret) => { delete ret.manageKeyHash; return ret; };

const folderSchema = new mongoose.Schema(
  {
    name: {
      type:     String,
      required: true,
      trim:     true,
    },

    // SHA-256 (hex) of the creator's manage key — see middleware/auth.js.
    manageKeyHash: { type: String, default: undefined },

    // Same token pattern as File — short token (see utils/token.js), auto-generated
    shareToken: {
      type:    String,
      unique:  true,
      sparse:  true,
      index:   true,
      // Wrapped on purpose: Mongoose calls a default function with the DOCUMENT as its
      // first argument, and generateToken's first parameter is `length` — passing the
      // function bare made it loop zero times and return an empty string.
      default: () => generateToken(),
    },

    // public  → visible in folders list
    // private → only accessible via shareToken
    // Indexed: every gallery load looks up private folders to hide their files.
    visibility: {
      type:    String,
      enum:    ["public", "private"],
      default: "public",
      index:   true,
    },

    // Same expiry rule as File — null means never expires.
    tokenExpiresAt: { type: Date, default: null },

    // Same view-count self-destruct rule as File — see models/File.js for
    // the full reasoning.
    maxViews:  { type: Number, default: null },
    viewCount: { type: Number, default: 0 },

    // A "vault" folder: every file inside is encrypted client-side under
    // ONE shared AES-256-GCM key (each file still gets its own random IV —
    // GCM requires that regardless of key reuse). The key itself never
    // reaches this server, same zero-knowledge rule as encrypted files.
    // Always forced private — see setFolderVisibility.
    encrypted: { type: Boolean, default: false },

    // Array of File _ids that belong to this folder
    files: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref:  "File",
      },
    ],
  },
  {
    timestamps: true,
    toJSON:     { virtuals: true, transform: dropSecrets }, // include virtuals in responses
  }
);

// Convenience virtual — avoids populating just to get a count
folderSchema.virtual("fileCount").get(function () {
  return this.files.length;
});

// The gallery loads "every private folder" on each request to hide their files, and
// the public folder list filters on visibility too — without an index both were
// full collection scans.
folderSchema.index({ visibility: 1, createdAt: -1 });

export default mongoose.model("Folder", folderSchema);
