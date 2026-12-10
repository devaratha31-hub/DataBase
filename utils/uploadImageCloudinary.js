import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET ?? process.env.CLOUDINARY_API_SECRET_KEY,
});

const uploadImageCloudinary = async (image, folder = "bunker/chat") => {
  const buffer = image?.buffer || Buffer.from(await image.arrayBuffer());

  const uploadResult = await new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ folder, resource_type: "image" }, (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      })
      .end(buffer);
  });

  return uploadResult;
};

export default uploadImageCloudinary;
