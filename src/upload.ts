import { basename, join, sep } from "path";
import { R2Config, UploadOptions, UploadResult } from "./types";
import { readFile } from "fs/promises";
import { readdirSync, writeFileSync } from "fs";
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { logger } from "./logger";

export class UploadService {

    private config: R2Config;
    private client: S3Client;
    private publicBucketUrl: string;
    private saveResult?: boolean
    constructor({ saveResult }: { saveResult?: boolean }) {
        this.config = this.validateEnv();
        this.client = new S3Client({
            region: this.config.region,
            endpoint: this.config.endpointUrl,
            credentials: {
                accessKeyId: this.config.accessKeyId,
                secretAccessKey: this.config.secretAccessKey,
            }
        });
        this.publicBucketUrl = this.config.publicUrl;
        this.saveResult = saveResult;
    }

    public async uploadToR2(uploadDir: string, prefix: string) {
        const files = this.getFilesOnly(uploadDir);
        if (files.length === 0) {
            logger.info('⚠️ No files found in directory');
            return [];
        }

        logger.info('⬆️  Starting uploads...\n');
        const results = await this.uploadFiles(files, {
            prefix: prefix,
            maxRetries: this.config.maxRetries,
            concurrency: this.config.concurrency
        });

        // Summary
        const successCount = results.filter(r => r.success).length;
        const failedCount = results.length - successCount;

        console.log('📊 Upload Summary:');
        console.log(`   Total files: ${results.length}`);
        console.log(`   ✅ Successful: ${successCount}`);
        console.log(`   ❌ Failed: ${failedCount}`);

        if (successCount > 0) {
            console.log(`\n🌐 Files are accessible via: ${this.publicBucketUrl}`);
        }

        if (!this.saveResult) return results;
        console.log('💾 Saving results...');
        const fileName = process.env.UPLOAD_RESULT_BASENAME || 'upload-result.csv'
        const baseFileName = join(uploadDir, fileName);

        this._saveResult(results, baseFileName);

        return results;
    }

    public async uploadFiles(files: string[], options: UploadOptions) {
        const { maxRetries = 3, concurrency = 5, prefix = '' } = options;

        const results: UploadResult[] = [];
        console.log(files)
        for (let i = 0; i < files.length; i += concurrency) {
            const batch = files.slice(i, i + concurrency);

            logger.info(`\n📦 Processing batch ${Math.floor(i / concurrency) + 1}/${Math.ceil(files.length / concurrency)}`);

            const batchResults = await Promise.all(
                batch.map(file => this.uploadFile(file, prefix, maxRetries))
            );

            results.push(...batchResults);
        }
        return results;
    }

    private async uploadFile(filePath: string, prefix: string, maxRetries: number = 3) {
        const fileContent = await readFile(filePath);
        const contentType = this.getContentType(filePath);
        const fileName = basename(filePath);
        const key = (prefix ? `${prefix}\\${fileName}` : fileName).split(sep).join("/");

        let attempt = 0;
        let lastError: Error | null = null;

        while (attempt < maxRetries) {
            // Prepare upload command
            try {
                const command = new PutObjectCommand({
                    Bucket: this.config.bucketName,
                    Key: key,
                    Body: fileContent,
                    ContentType: contentType,
                    Metadata: {},
                });
                await this.client.send(command)
                const publicUrl = this.publicBucketUrl ? `${this.publicBucketUrl}/${key}` : `undefined`;

                logger.info(`✓ Uploaded: ${publicUrl}`);

                return {
                    fileName,
                    key,
                    publicUrl,
                    success: true,
                };
            } catch (error) {
                lastError = error as Error;
                logger.error(`⚠️  Attempt ${attempt} failed for ${fileName}: ${error}`);

                if (attempt < maxRetries) {
                    // Exponential backoff
                    const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
                    logger.info(`⏳ Retrying in ${delay}ms...`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        }

        return {
            fileName,
            key,
            publicUrl: '',
            success: false,
            error: lastError?.message || 'Unknown error',
        };
    }

    private validateEnv() {
        const required = ['R2_ACCESS_KEY_ID', 'R2_BUCKET', 'R2_SECRET_ACCESS_KEY', 'R2_PUBLIC_URL'];
        const missing = required.filter(key => !process.env[key]);

        if (missing.length > 0) {
            throw new Error(
                `Missing required environment variables: ${missing.join(', ')}\n` +
                'Please check your .env file.'
            );
        }

        return {
            accessKeyId: process.env.R2_ACCESS_KEY_ID!,
            bucketName: process.env.R2_BUCKET!,
            secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
            region: process.env.R2_REGION,
            publicUrl: process.env.R2_PUBLIC_URL!,
            endpointUrl: process.env.R2_ENDPOINT,

            maxRetries: Number(process.env.MAX_RETRIES),
            concurrency: Number(process.env.CONCURRENCY)
        };
    }

    private getFilesOnly(dirPath: string) {
        const excludedExtensions = new Set(['.json', '.csv', '.docx']);
        return readdirSync(dirPath, { withFileTypes: true }).filter((dirent) => {
            if (!dirent.isFile()) return false;

            const lowerName = dirent.name.toLowerCase();
            return !Array.from(excludedExtensions).some(ext => lowerName.endsWith(ext));
        }).map((dirent) => join(dirPath, dirent.name));
    }

    public getContentType(filePath: string): string {
        const ext = filePath.split('.').pop()?.toLowerCase();

        const mimeTypes: Record<string, string> = {
            // Images
            'jpg': 'image/jpeg',
            'jpeg': 'image/jpeg',
            'png': 'image/png',
            'gif': 'image/gif',
            'webp': 'image/webp',
            'svg': 'image/svg+xml',
            'ico': 'image/x-icon',

            // Documents
            'pdf': 'application/pdf',
            'txt': 'text/plain',
            'csv': 'text/csv',
            'json': 'application/json',
            'xml': 'application/xml',

            // Archives
            'zip': 'application/zip',
            'tar': 'application/x-tar',
            'gz': 'application/gzip',

            // Media
            'mp4': 'video/mp4',
            'mp3': 'audio/mpeg',
            'wav': 'audio/wav',

            // Web
            'html': 'text/html',
            'css': 'text/css',
            'js': 'application/javascript',
        };

        return mimeTypes[ext || ''] || 'application/octet-stream';
    }

    private _saveResult(results: UploadResult[], filePath: string) {
        const lines = results.map(item => {
            const value = item.success ? item.publicUrl : item.error || "";
            return this.escapeCsv(value);
        });

        const csvContent = lines.join("\n");
        writeFileSync(filePath, csvContent, "utf8");
        logger.info(`✅ CSV saved: ${filePath}`);
    }

    private escapeCsv(value: string): string {
        const escaped = value.replace(/"/g, '""');
        return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
    }
}