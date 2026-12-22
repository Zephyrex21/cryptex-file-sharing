export async function checkBucketPrivacy(supabase, bucket) {
  try {
    const { data, error } = await supabase.storage.getBucket(bucket);
    if (error || typeof data?.public !== "boolean") return "unknown";
    return data.public ? "public" : "private";
  } catch { return "unknown"; }
}
