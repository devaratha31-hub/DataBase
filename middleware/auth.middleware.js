import UsersModel from "../models/UsersModel.js";

export async function authenticateStudent(req, res, next) {
  try {
    const redgNo = (req.body?.redgNo ?? req.query?.redgNo ?? req.headers["x-redg-no"] ?? "")
      .toString()
      .toUpperCase();
    const password =
      req.body?.password ?? req.query?.password ?? req.headers["x-password"] ?? "";

    if (!redgNo || !password) {
      return res.status(401).json({
        success: false,
        message: "Registration number and password are required",
      });
    }

    const student = await UsersModel.findOne({ number: redgNo, password });
    if (!student) {
      return res.status(401).json({
        success: false,
        message: "Invalid registration number or password",
      });
    }

    req.student = student;
    req.redgNo = redgNo;
    next();
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}
