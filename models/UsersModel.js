import mongoose from "mongoose";
const StudentSchema = new mongoose.Schema({
    number : {
        type: String
    },
    name : {
        type: String
    },
    password : {
        type : String
    },
    level : {
        type : Number,
        default : 1
    },
    year : {
        type : String
    },
    semester : {
        type : String
    },
    branch : {
        type : String
    },
    phonenumber : {
        type : String
    },
    email : {
        type : String
    },
    attendance : {
        type : Number,
        default : 0
    },
    lastupdated : {
        type : Date,
        default : Date.now
    },
    gender : {
        type : String
    },
    profilePictureUrl: {
        type: String,
        default: null,
    },
    pushTokens: {
        type: [String],
        default: [],
    },
    // Section classification (lib/sectionAssigner.js, scripts/update-db-sections.js)
    section: { type: String },
    study_year: { type: Number },
    resolved_branch: { type: String },
    timetable_sig: { type: String },
}, {timestamps: true});
const StudentModel = mongoose.model('Student', StudentSchema);
export default StudentModel;
