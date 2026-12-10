import uploadImageCloudinary from "../utils/uploadImageCloudinary.js";
import supabaseAdmin from "../config/supabaseAdmin.js";

function isImageMime(mimetype) {
  return (mimetype ?? "").startsWith("image/");
}

const uploadChatFile = async (file, options = {}) => {
  const folder = options.folder ?? "bunker/chat";

  if (isImageMime(file.mimetype)) {
    const uploaded = await uploadImageCloudinary(file, folder);
    if (!uploaded?.secure_url) {
      throw new Error("Image not uploaded");
    }

    return {
      path: uploaded.public_id,
      previewLink: uploaded.secure_url,
      fileName: file.originalname,
      fileType: file.mimetype,
    };
  }

  const fileName = `chat/${Date.now()}-${Math.random().toString(36).slice(2)}-${file.originalname}`;

  const { data, error } = await supabaseAdmin.storage
    .from("AttendanceTracker")
    .upload(fileName, file.buffer, {
      contentType: file.mimetype,
    });

  if (error) throw error;

  const { data: publicUrl } = supabaseAdmin.storage
    .from("AttendanceTracker")
    .getPublicUrl(fileName);

  return {
    path: data.path,
    previewLink: publicUrl.publicUrl,
    fileName: file.originalname,
    fileType: file.mimetype,
  };
};

export default uploadChatFile;
