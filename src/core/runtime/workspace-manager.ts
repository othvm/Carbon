import * as fs from 'node:fs';
import * as path from 'node:path';

export interface WorkspaceFile {
  name: string;
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  modifiedAt: Date;
  isArtifact: boolean;
}

export class WorkspaceManager {
  private static instance: WorkspaceManager;
  private scratchDir: string;
  private artifactsDir: string;

  private constructor() {
    this.scratchDir = path.resolve(process.cwd(), 'workspace', 'scratch');
    this.artifactsDir = path.resolve(process.cwd(), 'workspace', 'artifacts');
    this.ensureDirs();
  }

  public static getInstance(): WorkspaceManager {
    if (!WorkspaceManager.instance) {
      WorkspaceManager.instance = new WorkspaceManager();
    }
    return WorkspaceManager.instance;
  }

  private ensureDirs(): void {
    if (!fs.existsSync(this.scratchDir)) fs.mkdirSync(this.scratchDir, { recursive: true });
    if (!fs.existsSync(this.artifactsDir)) fs.mkdirSync(this.artifactsDir, { recursive: true });
  }

  public getScratchDir(): string {
    return this.scratchDir;
  }

  public getArtifactsDir(): string {
    return this.artifactsDir;
  }

  public resolvePath(filename: string, isArtifact: boolean = false): string {
    const targetDir = isArtifact ? this.artifactsDir : this.scratchDir;
    // Prevent path traversal
    const safeName = path.basename(filename);
    return path.join(targetDir, safeName);
  }

  public writeFile(filename: string, content: string, isArtifact: boolean = false): string {
    const fullPath = this.resolvePath(filename, isArtifact);
    fs.writeFileSync(fullPath, content, 'utf-8');
    return fullPath;
  }

  public readFile(filename: string, isArtifact: boolean = false): string {
    const fullPath = this.resolvePath(filename, isArtifact);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`File not found: ${fullPath}`);
    }
    return fs.readFileSync(fullPath, 'utf-8');
  }

  public fileExists(filename: string, isArtifact: boolean = false): boolean {
    const fullPath = this.resolvePath(filename, isArtifact);
    return fs.existsSync(fullPath);
  }

  public listFiles(): WorkspaceFile[] {
    const results: WorkspaceFile[] = [];

    const scan = (dir: string, isArtifact: boolean) => {
      if (!fs.existsSync(dir)) return;
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const fullPath = path.join(dir, file);
        const stats = fs.statSync(fullPath);
        if (stats.isFile()) {
          results.push({
            name: file,
            relativePath: path.relative(process.cwd(), fullPath),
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
    const files = fs.readdirSync(this.scratchDir);
    let count = 0;
    for (const f of files) {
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
