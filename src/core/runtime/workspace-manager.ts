import * as fs from 'node:fs';
import * as path from 'node:path';
import { CARBON_ROOT, carbonPath, isPathInside } from '../config/paths.js';

export interface WorkspaceFile {
  name: string;
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  modifiedAt: Date;
  isArtifact: boolean;
}

const MAX_READ_BYTES = 2 * 1024 * 1024;

export class WorkspaceManager {
  private static instance: WorkspaceManager;
  private scratchDir: string;
  private artifactsDir: string;

  private constructor() {
    this.scratchDir = carbonPath('workspace', 'scratch');
    this.artifactsDir = carbonPath('workspace', 'artifacts');
    this.ensureDirs();
  }

  public static getInstance(): WorkspaceManager {
    if (!WorkspaceManager.instance) {
      WorkspaceManager.instance = new WorkspaceManager();
    }
    return WorkspaceManager.instance;
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.scratchDir, { recursive: true });
    fs.mkdirSync(this.artifactsDir, { recursive: true });
  }

  public getScratchDir(): string {
    return this.scratchDir;
  }

  public getArtifactsDir(): string {
    return this.artifactsDir;
  }

  public getWorkspaceRoot(): string {
    return carbonPath('workspace');
  }

  /** Resolve a single filename inside scratch/artifacts, rejecting traversal. */
  public resolvePath(filename: string, isArtifact: boolean = false): string {
    const targetDir = isArtifact ? this.artifactsDir : this.scratchDir;
    const safeName = path.basename(String(filename || '').replace(/\\/g, '/'));
    if (!safeName || safeName === '.' || safeName === '..') {
      throw new Error('A valid file name is required.');
    }
    const resolved = path.join(targetDir, safeName);
    if (!isPathInside(targetDir, resolved)) {
      throw new Error('Path escapes the Carbon workspace.');
    }
    return resolved;
  }

  public writeFile(filename: string, content: string, isArtifact: boolean = false): string {
    const fullPath = this.resolvePath(filename, isArtifact);
    fs.writeFileSync(fullPath, content, 'utf-8');
    return fullPath;
  }

  public readFile(filename: string, isArtifact: boolean = false): string {
    const fullPath = this.resolvePath(filename, isArtifact);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`File not found: ${path.basename(fullPath)}`);
    }
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) throw new Error('Requested path is not a file.');
    if (stat.size > MAX_READ_BYTES) {
      throw new Error(
        `File is ${stat.size} bytes; Carbon refuses to read more than ${MAX_READ_BYTES} bytes at once.`
      );
    }
    return fs.readFileSync(fullPath, 'utf-8');
  }

  /**
   * Read a user-supplied path only when it lives inside the Carbon workspace.
   * Used by import/analysis tools that used to happily read any file on disk.
   */
  public readWorkspaceTextFile(rawPath: string): { path: string; content: string } {
    const resolved = path.resolve(String(rawPath || '').trim());
    const roots = [this.artifactsDir, this.scratchDir, carbonPath('workspace')];
    if (!roots.some((root) => isPathInside(root, resolved))) {
      throw new Error(
        'Only files inside the Carbon workspace (workspace/scratch or workspace/artifacts) can be read.'
      );
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new Error('Requested path is not a file.');
    if (stat.size > MAX_READ_BYTES) {
      throw new Error(`File is too large (${stat.size} bytes, limit ${MAX_READ_BYTES}).`);
    }
    return { path: resolved, content: fs.readFileSync(resolved, 'utf-8') };
  }

  public fileExists(filename: string, isArtifact: boolean = false): boolean {
    const fullPath = this.resolvePath(filename, isArtifact);
    return fs.existsSync(fullPath);
  }

  public listFiles(): WorkspaceFile[] {
    const results: WorkspaceFile[] = [];

    const scan = (dir: string, isArtifact: boolean) => {
      if (!fs.existsSync(dir)) return;
      for (const file of fs.readdirSync(dir)) {
        const fullPath = path.join(dir, file);
        const stats = fs.statSync(fullPath);
        if (stats.isFile()) {
          results.push({
            name: file,
            relativePath: path.relative(CARBON_ROOT, fullPath),
            absolutePath: fullPath,
            sizeBytes: stats.size,
            modifiedAt: stats.mtime,
            isArtifact,
          });
        }
      }
    };

    scan(this.scratchDir, false);
    scan(this.artifactsDir, true);
    return results;
  }

  public cleanScratch(): number {
    if (!fs.existsSync(this.scratchDir)) return 0;
    let count = 0;
    for (const f of fs.readdirSync(this.scratchDir)) {
      try {
        fs.unlinkSync(path.join(this.scratchDir, f));
        count++;
      } catch {
        // ignore locked files
      }
    }
    return count;
  }
}
