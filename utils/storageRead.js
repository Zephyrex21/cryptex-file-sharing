// Storage URLs are capabilities. Sign only database-owned paths, and never
// return the signed URL to the recipient. Legacy external objects keep their
// existing URL; the private-bucket migration requires inventorying those first.
export const privateStorageEnabled = () => process.env.STORAGE_PRIVATE_MODE !== "false";

export async function storageReadUrl(supabase, bucket, file) {
  if (privateStorageEnabled() && file.filePath) {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(file.filePath, 120);
    if (error || !data?.signedUrl) throw new Error("Storage object not available");
    return data.signedUrl;
  }
  return file.fileUrl || file.cloudinaryUrl || null;
}
