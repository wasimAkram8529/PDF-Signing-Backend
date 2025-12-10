const express = require("express");
const bodyParser = require("body-parser");
const fs = require("fs/promises");
const path = require("path");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const crypto = require("crypto");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const SignedDoc = require("./models/SignedDoc");
const cors = require("cors");

dotenv.config();

const app = express();

const MONGODB_URI = process.env.MONGO_URI;
const PORT = process.env.PORT || 5000;
const PDF_STORE = process.env.PDF_STORE || path.resolve("pdf-store");
const SIGNED_STORE = process.env.SIGNED_STORE || path.resolve("signed-pdfs");
const FRONTEND_URL = process.env.FRONTEND_URL;
const BACKEND_URL = process.env.BACKEND_URL;

app.use(bodyParser.json({ limit: "30mb" }));
app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
  })
);

function hashByteCode(byteCode) {
  const hashValue = crypto.createHash("sha256");
  const updateHashValue = hashValue.update(byteCode);
  return updateHashValue.digest("hex");
}

function convertBase64ToArray(url) {
  const matchedArray = url.match(/^data:(.+);base64,(.+)$/);

  if (matchedArray) {
    const b64 = matchedArray[2];
    return new Uint8Array(Buffer.from(b64, "base64"));
  }

  return new Uint8Array(Buffer.from(url, "base64"));
}

app.post("/sign-pdf", async (req, res) => {
  try {
    const { pdfId, signatureBase64, fields } = req.body;
    if (!pdfId || !fields)
      return res
        .status(400)
        .json({
          error: "missing parameters, Please enter all the required values",
        });

    const pdfPath = path.resolve(PDF_STORE, `${pdfId}.pdf`);
    const srcByteCode = await fs.readFile(pdfPath);
    const originalHash = hashByteCode(srcByteCode);

    const pdfDoc = await PDFDocument.load(srcByteCode);

    const helveticaFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

    let signImage, signImageDimensions;
    if (signatureBase64) {
      const sigBytes = convertBase64ToArray(signatureBase64);
      try {
        signImage = await pdfDoc.embedPng(sigBytes);
      } catch {
        signImage = await pdfDoc.embedJpg(sigBytes);
      }
      signImageDimensions = signImage.scale(1);
    }

    for (const field of fields) {
      const pageIndex = field.pageIndex || 0;
      const page = pdfDoc.getPage(pageIndex);
      const { width: pageW, height: pageH } = page.getSize();

      const boxX = field.xPct * pageW;
      const boxTopY = field.yPct * pageH;
      const boxW = field.wPct * pageW;
      const boxH = field.hPct * pageH;
      const boxY = pageH - boxTopY - boxH;

      if (field.type === "signature" && signImage) {
        const scale = Math.min(
          boxW / signImageDimensions.width,
          boxH / signImageDimensions.height,
          1
        );
        const drawW = signImageDimensions.width * scale;
        const drawH = signImageDimensions.height * scale;
        const drawX = boxX + (boxW - drawW) / 2;
        const drawY = boxY + (boxH - drawH) / 2;

        page.drawImage(signImage, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
        });
      } else if (field.type === "text" || field.type === "date") {
        if (!field.value) continue;

        const fontSize = boxH * 0.2;

        page.drawText(String(field.value), {
          x: boxX + 2,
          y: boxY + boxH / 2 - fontSize / 3,
          size: fontSize,
          font: helveticaFont,
          color: rgb(0, 0, 0),
          maxWidth: boxW,
        });
      } else if (field.type === "image") {
        if (!field.value) continue;

        const imgBytes = convertBase64ToArray(field.value);
        let embeddedImage;
        try {
          embeddedImage = await pdfDoc.embedPng(imgBytes);
        } catch {
          embeddedImage = await pdfDoc.embedJpg(imgBytes);
        }

        const imgDims = embeddedImage.scale(1);

        const scale = Math.min(boxW / imgDims.width, boxH / imgDims.height, 1);
        const drawW = imgDims.width * scale;
        const drawH = imgDims.height * scale;
        const drawX = boxX + (boxW - drawW) / 2;
        const drawY = boxY + (boxH - drawH) / 2;

        page.drawImage(embeddedImage, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
        });
      }
    }

    const signedBytes = await pdfDoc.save();
    const signedHash = hashByteCode(Buffer.from(signedBytes));

    await fs.mkdir(SIGNED_STORE, { recursive: true });
    const outName = `${pdfId}-signed-${Date.now()}.pdf`;
    const outPath = path.resolve(SIGNED_STORE, outName);
    await fs.writeFile(outPath, signedBytes);

    const rec = await SignedDoc.create({
      pdfId,
      originalHash,
      signedHash,
      fields,
      signedFilename: outName,
    });

    const publicUrl = `${BACKEND_URL}/signed-pdfs/${outName}`;
    res.json({ ok: true, url: publicUrl, dbId: rec._id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.use("/signed-pdfs", express.static(SIGNED_STORE));

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    await fs.mkdir(PDF_STORE, { recursive: true });
    await fs.mkdir(SIGNED_STORE, { recursive: true });
    console.log("connected to mongo");
    app.listen(PORT, () => console.log("server listening on port: ", PORT));
  } catch (error) {
    console.error(error);
  }
}

start();
