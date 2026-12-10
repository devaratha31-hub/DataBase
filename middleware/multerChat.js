import multer from "multer";

const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|gif)$/i;
const DOC_EXT = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|zip|rar)$/i;

function isChatImage(file) {
  const mime = (file.mimetype || "").toLowerCase();
  const name = (file.originalname || "").toLowerCase();

  if (mime.startsWith("image/")) return true;
  if (mime === "image/jpg") return true;
  if (IMAGE_EXT.test(name)) return true;
  if (mime === "application/octet-stream" && IMAGE_EXT.test(name)) return true;
  return false;
}

function isFriendDocument(file) {
  const mime = (file.mimetype || "").toLowerCase();
  const name = (file.originalname || "").toLowerCase();

  if (mime === "application/pdf") return true;
  if (mime.startsWith("text/")) return true;
  if (mime.includes("word") || mime.includes("excel") || mime.includes("powerpoint")) return true;
  if (mime.includes("document") || mime.includes("spreadsheet") || mime.includes("presentation")) {
    return true;
  }
  if (DOC_EXT.test(name)) return true;
  if (mime === "application/octet-stream" && DOC_EXT.test(name)) return true;
  return false;
}

function isFriendAttachment(file) {
  return isChatImage(file) || isFriendDocument(file);
}

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (isChatImage(file)) return cb(null, true);
    cb(new Error("Only image files (JPG, PNG, WEBP) are allowed"));
  },
});

const friendUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (isFriendAttachment(file)) return cb(null, true);
    cb(new Error("Only images and documents (PDF, DOC, XLS, TXT, etc.) are allowed"));
  },
});

export function uploadChatImage(req, res, next) {
  chatUpload.single("file")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
    next();
  });
}

export function uploadFriendAttachment(req, res, next) {
  friendUpload.single("file")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
    next();
  });
}

export default chatUpload;
