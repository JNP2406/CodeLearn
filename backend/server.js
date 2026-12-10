const express = require("express");
const http = require("http");
const path = require("path");
const db = require("./db");

const authRoutes = require("./routes/auth");
const courseRoutes = require("./routes/courses");
const progressRoutes = require("./routes/progress");
const materialRoutes = require("./routes/materials");
const quizRoutes = require("./routes/quizzes");
const caseStudyRoutes = require("./routes/caseStudies");
const certificateRoutes = require("./routes/certificates");
const profileRoutes = require("./routes/profiles");
const mentoringRoutes = require("./routes/mentorings");
const notificationRoutes = require("./routes/notifications");
const mentorCertificateRoutes = require("./routes/mentorCertificates");
const messageRoutes = require("./routes/messages");
const initializeChatSocket = require("./socket/chatSocket");
const { syncMentoringStatuses } = require("./utils/mentoringLifecycle");

const app = express();
const server = http.createServer(app);
const io = initializeChatSocket(server);

const PORT = 3001;
const LIFECYCLE_SYNC_INTERVAL_MS = 30000;

let lifecycleSyncRunning = false;

app.set("io", io);

app.use(express.json());

app.use(
  "/materials",
  express.static(path.join(__dirname, "uploads", "materials")),
);

app.use(
  "/certificates",
  express.static(path.join(__dirname, "uploads", "certificates")),
);

app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.use("/api/auth", authRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/progress", progressRoutes);
app.use("/api/materials", materialRoutes);
app.use("/api/quiz", quizRoutes);
app.use("/api/case-study", caseStudyRoutes);
app.use("/api/certificates", certificateRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/mentorings", mentoringRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/mentor-certificates", mentorCertificateRoutes);
app.use("/api/messages", messageRoutes);

app.get("/api/health", async (req, res) => {
  try {
    await db.query("SELECT 1");

    res.status(200).json({
      message: "CodeLearn API is running",
      database: "connected",
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "CodeLearn API is running",
      database: "disconnected",
    });
  }
});

async function runPeriodicLifecycleSync() {
  if (lifecycleSyncRunning) {
    console.log(
      "[Lifecycle] Synchronization skipped: previous process still running",
    );
    return;
  }

  lifecycleSyncRunning = true;

  try {
    const changed = await syncMentoringStatuses();

    console.log(
      `[Lifecycle] ${new Date().toISOString()} - Periodic synchronization completed: ${changed} mentoring(s) updated`,
    );
  } catch (error) {
    console.error(
      "[Lifecycle] Periodic synchronization failed:",
      error,
    );
  } finally {
    lifecycleSyncRunning = false;
  }
}

function startPeriodicLifecycleSync() {
  setInterval(
    runPeriodicLifecycleSync,
    LIFECYCLE_SYNC_INTERVAL_MS,
  );

  console.log(
    "Periodic lifecycle synchronization enabled (every 30 seconds)",
  );
}

async function startServer() {
  try {
    console.log("Starting mentoring lifecycle synchronization...");

    const changed = await syncMentoringStatuses();

    console.log(
      `Startup lifecycle synchronization completed: ${changed} mentoring(s) updated`,
    );

    server.listen(PORT, () => {
      console.log(`CodeLearn API running on http://localhost:${PORT}`);
      console.log("Socket.IO real-time chat is ready");

      startPeriodicLifecycleSync();
    });
  } catch (error) {
    console.error("Startup lifecycle synchronization failed:", error);
    process.exit(1);
  }
}

startServer();