import { join } from "path";
import { UploadService } from "./upload";
import 'dotenv/config';

const baseDir = process.env.BASE_DIR!;
const uploadDir = process.env.UPLOAD_DIR!;
const inventoryPath = join(baseDir, uploadDir)
const US = new UploadService({ saveResult: true })
US.uploadToR2(inventoryPath, uploadDir)