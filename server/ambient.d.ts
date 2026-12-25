declare module 'express' {
  import type { IncomingMessage, Server, ServerResponse } from 'node:http';

  export interface Request extends IncomingMessage {
    params: Record<string, string>;
    query: Record<string, string | string[] | undefined>;
    body: Record<string, unknown>;
    path: string;
    files?: NonNullable<Request['file']>[];
    file?: {
      originalname: string;
      mimetype: string;
      buffer?: Buffer;
      path?: string;
      size: number;
    };
  }

  export interface Response extends ServerResponse {
    status(code: number): this;
    json(body: unknown): this;
    send(body: unknown): this;
    sendFile(filePath: string): void;
    flushHeaders?(): void;
  }

  export type NextFunction = (err?: unknown) => void;
  export type RequestHandler = (req: Request, res: Response, next: NextFunction) => unknown;

  export interface ExpressApp {
    use(path: string, ...handlers: RequestHandler[]): this;
    use(...handlers: RequestHandler[]): this;
    use(...handlers: unknown[]): this;
    get(path: string, ...handlers: RequestHandler[]): this;
    post(path: string, ...handlers: RequestHandler[]): this;
    patch(path: string, ...handlers: RequestHandler[]): this;
    delete(path: string, ...handlers: RequestHandler[]): this;
    listen(port: number, host: string, cb?: () => void): Server;
  }

  interface ExpressFactory {
    (): ExpressApp;
    json(options?: { limit?: string }): RequestHandler;
    static(root: string): RequestHandler;
  }

  const express: ExpressFactory;
  export default express;
}

declare module 'multer' {
  import type { RequestHandler } from 'express';

  interface MulterInstance {
    array(fieldName: string, count: number): RequestHandler;
    single(fieldName: string): RequestHandler;
  }

  interface MulterFactory {
    (options?: { storage?: unknown; limits?: { fileSize?: number; files?: number } }): MulterInstance;
    memoryStorage(): unknown;
    diskStorage(options: {
      destination: (req: unknown, file: unknown, cb: (error: Error | null, destination: string) => void) => void;
      filename: (req: unknown, file: unknown, cb: (error: Error | null, filename: string) => void) => void;
    }): unknown;
  }

  const multer: MulterFactory;
  export default multer;
}
