import { Router } from "express";
import { pushToSection } from "../controllers/push.controller.js";

const pushRouter = Router();

// Trigger a push to a whole section. Plumbing only — the attendance watcher calls this.
// TODO: protect with an internal secret/header before exposing publicly.
pushRouter.post("/section", pushToSection);

export default pushRouter;
