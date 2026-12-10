import PdfModel from "../models/Pdf.model.js";
import uploadFileSupabase from "../services/uploadFileSupabase.js";
import StudentModel from "../models/UsersModel.js";

export const uploadFileController = async (req, res) => {
  try {
    const files = req.files;

    if (!files?.length) {
      return res.status(400).json({
        message: "No files provided",
        success: false
      });
    }

    const uploadedFiles = await Promise.all(
      files.map(async (file) => {
        const uploadedFile = await uploadFileSupabase(file);
        return {
          path: uploadedFile.path,
          previewLink: uploadedFile.previewLink,
          original_name: file.originalname
        };
      })
    );

    return res.status(200).json({
      message: `${uploadedFiles.length} file(s) uploaded successfully`,
      success: true,
      data: uploadedFiles
    });

  } catch (error) {
    console.error("Controller Error:", error);
    return res.status(500).json({
      message: error.message,
      success: false
    });
  }
};

export const uploadPdf = async (req, res) => {
  try {
    const { RedgNo, Branch, Year, Subject, Title, Url } = req.body;
    const uploadPdfData = new PdfModel({ RedgNo, Branch, Year, Subject, Url, Title });
    await uploadPdfData.save();
    return res.status(200).json({
      message: "Pdf uploaded successfully",
      success: true,
      data: uploadPdfData
    });
  } catch (error) {
    return res.status(500).json({
      message: error.message,
      success: false
    })
  }
}

export const getByBranch = async (req, res) => {
  try {
    const { year, branch } = req.params;
    const pdfs = await PdfModel.find({ Year: { $in: [year] }, Branch: { $in: [branch] } });
    return res.status(200).json({
      message: "Pdf fetched by branch successfully",
      success: true,
      data: pdfs
    });
  } catch (error) {
    return res.status(500).json({
      message: error.message,
      success: false
    })

  }
}
export const getBySubject = async (req, res) => {
  try {
    const { year, branch, subject } = req.params;
    const pdfs = await PdfModel.find({ Year: { $in: [year] }, Branch: { $in: [branch] }, Subject: subject });
    return res.status(200).json({
      message: "Pdf fetched by subject successfully",
      success: true,
      data: pdfs
    });
  } catch (error) {
    return res.status(500).json({
      message: error.message,
      success: false
    })
  }
}
export const getBySearch = async (req, res) => {
  try {
    const { search, page } = req.query;
    const limit = 12;
    const skip = (page - 1) * limit;
    const regex = new RegExp(search, "i");
    const query = {
      $or: [
        { Branch: { $elemMatch: { $regex: regex } } },
        { Year: { $elemMatch: { $regex: regex } } },
        { Subject: { $regex: regex } },
        { Title: { $regex: regex } },
      ]
    }
    const [pdfs, total] = await Promise.all([
      PdfModel.find(query).skip(skip).limit(limit),
      PdfModel.countDocuments(query)
    ]);

    return res.status(200).json({
      message: "Pdf fetched by search successfully",
      success: true,
      data: pdfs,
      totalPages: Math.ceil(total / limit),
      page: page
    });
  } catch (error) {
    return res.status(500).json({
      message: error.message,
      success: false
    })
  }
}
export const deletePdf = async (req, res) => {
  try {
    const { id, redgNo, password } = req.body;
    const student = await StudentModel.findOne({ number: redgNo, password: password });
    if (!student) {
      return res.status(401).json({
        message: "Unauthorized",
        success: false
      });
    }
    const pdf = await PdfModel.findByIdAndDelete(id);
    return res.status(200).json({
      message: "Pdf deleted successfully",
      success: true,
      data: pdf
    });
  } catch (error) {
    return res.status(500).json({
      message: error.message,
      success: false
    })
  }
}
export const updatePdf = async (req, res) => {
  try {
    const { id, Branch, Year } = req.body;
    const pdf = await PdfModel.findByIdAndUpdate(id, { Branch: Branch, Year: Year });
    return res.status(200).json({
      message: "Pdf updated successfully",
      success: true,
      data: pdf
    });
  } catch (error) {
    return res.status(500).json({
      message: error.message,
      success: false
    })
  }
}
