/**
 * Configuration interface for R2 uploader
 */
export interface R2Config {
    accessKeyId: string;
    bucketName: string;
    secretAccessKey: string;
    region?: string;
    publicUrl: string;
    endpointUrl?: string;

    maxRetries?: number
    concurrency?: number
}

/**
 * Upload result for a single file
 */
export interface UploadResult {
    fileName: string;
    key: string;
    publicUrl: string;
    success: boolean;
    error?: string;
}

/**
 * Upload options
 */
export interface UploadOptions {
    maxRetries?: number;
    concurrency?: number;
    prefix?: string;
}
