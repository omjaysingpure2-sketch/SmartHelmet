export const ESP32_ARDUINO_INO = `/*
 * HelmGuard AI — ESP32-S3 Smart Helmet Safety Indicator Firmware
 * Hardware: ESP32-S3 Dev Board + Green LED (GPIO 15) + Red LED (GPIO 16)
 * Buzzer-Free Design: Visual LED alerts only (no buzzer attached).
 *
 * Wiring:
 *   GPIO 15 -> 220 ohm resistor -> Green LED (+) Anode | (-) Cathode -> GND
 *   GPIO 16 -> 220 ohm resistor -> Red LED   (+) Anode | (-) Cathode -> GND
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <ArduinoJson.h>

// ====== EDIT THESE SETTINGS ======
const char* WIFI_SSID     = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// URL of your running HelmGuard AI server (example: http://192.168.1.50:3000)
const char* SERVER_BASE_URL = "http://YOUR_LAPTOP_IP:3000";

const int GREEN_LED_PIN = 15; // Safe: Helmet Detected
const int RED_LED_PIN   = 16; // Warning: No Helmet / Triple Riding

const unsigned long POLL_INTERVAL_MS = 1500;
unsigned long lastPollTime = 0;

WebServer localServer(80);
String currentState = "UNCERTAIN";

void applyLedState(const String& state) {
  currentState = state;
  if (state == "SAFE") {
    digitalWrite(GREEN_LED_PIN, HIGH);
    digitalWrite(RED_LED_PIN, LOW);
  } else if (state == "WARNING") {
    digitalWrite(GREEN_LED_PIN, LOW);
    digitalWrite(RED_LED_PIN, HIGH);
  } else {
    // UNCERTAIN or NO_RIDER -> Both LEDs OFF
    digitalWrite(GREEN_LED_PIN, LOW);
    digitalWrite(RED_LED_PIN, LOW);
  }
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 30) {
    delay(500);
    Serial.print(".");
    attempts++;
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Wi-Fi connected. ESP32-S3 IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("Wi-Fi connection failed. Will retry automatically.");
  }
}

// Optional HTTP Push Endpoint: POST http://<ESP32_IP>/led?state=SAFE|WARNING|UNCERTAIN
void handleLedPush() {
  String nextState = localServer.arg("state");
  nextState.toUpperCase();
  if (nextState != "SAFE" && nextState != "WARNING" && nextState != "UNCERTAIN") {
    localServer.send(400, "application/json", "{\\"error\\":\\"Invalid state\\"}");
    return;
  }
  applyLedState(nextState);
  String payload = "{\\"ok\\":true,\\"state\\":\\"" + currentState + "\\",\\"buzzer\\":false}";
  localServer.send(200, "application/json", payload);
}

void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  String url = String(SERVER_BASE_URL) + "/api/hardware/status";
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  String body = "{\\"heartbeat\\":true,\\"deviceIp\\":\\"" + WiFi.localIP().toString() +
                "\\",\\"rssi\\":" + String(WiFi.RSSI()) +
                ",\\"firmwareVersion\\":\\"1.0.0\\"," +
                "\\"greenLed\\":" + (currentState == "SAFE" ? "true" : "false") + "," +
                "\\"redLed\\":" + (currentState == "WARNING" ? "true" : "false") + "}";
  http.POST(body);
  http.end();
}

void pollServerCommand() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  String url = String(SERVER_BASE_URL) + "/api/hardware/command";
  http.begin(url);
  http.setTimeout(2000);
  int httpCode = http.GET();
  if (httpCode == HTTP_CODE_OK) {
    String resp = http.getString();
    StaticJsonDocument<256> doc;
    if (!deserializeJson(doc, resp)) {
      String cmd = doc["state"] | "UNCERTAIN";
      cmd.toUpperCase();
      applyLedState(cmd);
    }
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(GREEN_LED_PIN, OUTPUT);
  pinMode(RED_LED_PIN, OUTPUT);
  applyLedState("UNCERTAIN");

  connectWiFi();
  localServer.on("/led", HTTP_POST, handleLedPush);
  localServer.on("/led", HTTP_GET, handleLedPush);
  localServer.begin();
  sendHeartbeat();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    applyLedState("UNCERTAIN");
    connectWiFi();
  }
  localServer.handleClient();
  if (millis() - lastPollTime >= POLL_INTERVAL_MS) {
    lastPollTime = millis();
    pollServerCommand();
  }
}`;

export const FASTAPI_YOLO_PY = `# HelmGuard AI — Optional Python FastAPI + YOLOv8 Helmet & Triple-Riding Backend
# Use alongside the web app when deploying a local trained best.pt YOLO checkpoint.

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
import cv2
from ultralytics import YOLO
import os

app = FastAPI(title="HelmGuard AI - YOLO Detection Service")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

MODEL_PATH = os.getenv("HELMET_MODEL_PATH", "models/helmet_best.pt")
model = YOLO(MODEL_PATH) if os.path.exists(MODEL_PATH) else None

def box_iou_overlap(person_box, vehicle_box):
    px1, py1, px2, py2 = person_box
    vx1, vy1, vx2, vy2 = vehicle_box
    ix1, iy1 = max(px1, vx1), max(py1, vy1)
    ix2, iy2 = min(px2, vx2), min(py2, vy2)
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = (ix2 - ix1) * (iy2 - iy1)
    p_area = max(1, (px2 - px1) * (py2 - py1))
    return inter / p_area

@app.get("/api/model/status")
def model_status():
    return {
        "available": model is not None,
        "model_path": MODEL_PATH,
        "message": "YOLO model ready." if model else f"Model file not found at {MODEL_PATH}."
    }

@app.post("/api/detect/image")
async def detect_image(file: UploadFile = File(...), confidenceThreshold: float = Form(60.0)):
    if model is None:
        raise HTTPException(status_code=503, detail="Trained YOLO model (helmet_best.pt) not loaded.")
    raw = await file.read()
    arr = np.frombuffer(raw, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid image file.")

    h, w = img.shape[:2]
    results = model.predict(img, conf=confidenceThreshold / 100.0, verbose=False)[0]
    vehicles, riders = [], []
    for i, box in enumerate(results.boxes):
        cls_name = results.names[int(box.cls[0])].lower()
        conf = round(float(box.conf[0]) * 100, 1)
        x1, y1, x2, y2 = [float(v) for v in box.xyxy[0]]
        norm = [int(y1/h*1000), int(x1/w*1000), int(y2/h*1000), int(x2/w*1000)]
        if cls_name in ("motorcycle", "scooter"):
            vehicles.append({"id": f"V{len(vehicles)+1}", "type": cls_name, "bbox": norm, "confidence": conf})
        elif cls_name in ("helmet", "no_helmet", "without_helmet", "rider"):
            riders.append({"id": f"R{len(riders)+1}", "class": cls_name, "bbox": norm, "confidence": conf})

    return {"vehicles": vehicles, "riders": riders}
`;

export const REQUIREMENTS_TXT = `fastapi==0.115.6
uvicorn[standard]==0.34.0
ultralytics==8.3.50
opencv-python-headless==4.10.0.84
python-multipart==0.0.20
numpy==2.1.3
`;

export const YOLO_TRAINING_GUIDE = `# Training a Custom YOLO Helmet & Triple-Riding Model

1. Collect or download a labeled dataset containing classes:
   - helmet
   - no_helmet
   - motorcycle
   - scooter
   - rider

2. Create data.yaml:
   path: ./dataset
   train: images/train
   val: images/val
   nc: 5
   names: [helmet, no_helmet, motorcycle, scooter, rider]

3. Install Ultralytics and run training:
   pip install -r requirements.txt
   yolo detect train data=data.yaml model=yolov8s.pt epochs=60 imgsz=640

4. Copy the trained weights:
   models/helmet_best.pt -> configured via HELMET_MODEL_PATH env var

5. Start the FastAPI service:
   uvicorn main:app --host 0.0.0.0 --port 8000`;

export const WINDOWS_SETUP_GUIDE = `# Running HelmGuard AI on a Windows Laptop

1. Install Node.js 20 LTS (https://nodejs.org/)
2. Open PowerShell inside the project folder:
   npm install
3. Set GEMINI_API_KEY in .env (for built-in Vision detection)
4. Start the development server:
   npm run dev
5. Open http://localhost:3000 in Chrome or Edge:
   - Click "Live Detection" -> "Start Camera"
   - Allow browser Camera permission (laptop webcam opens by default)
6. Optional ESP32-S3 Setup (Arduino IDE):
   - Install "esp32 by Espressif Systems" board package
   - Install "ArduinoJson" library from Library Manager
   - Connect Green LED to GPIO 15 and Red LED to GPIO 16 (with 220 ohm resistors, NO buzzer)
   - Update WIFI_SSID, WIFI_PASSWORD, and SERVER_BASE_URL to your laptop LAN IP
   - Select board "ESP32S3 Dev Module" and click Upload`;
