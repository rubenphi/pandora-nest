import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { FilesService } from '../files/files.service';
import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { User } from '../users/user.entity';
import { BrandingAudit } from './branding-audit.entity';
import {
  BrandingAssetType,
  BrandingConfig,
  DEFAULT_BRANDING_CONFIG,
} from './branding.interface';
import { Institute } from './institute.entity';
import { UpdateBrandingDto } from './dto/update-branding.dto';

export type BrandingResponse = {
  config: BrandingConfig;
  assets: Record<BrandingAssetType, string | null>;
};

const ASSETS: Record<BrandingAssetType, string[]> = {
  logo: ['logo.png', 'logo.jpg'],
  watermark: ['marca-de-agua.png', 'marca-de-agua.jpg'],
  signatureRector: ['firma-rector.png', 'firma-rector.jpg'],
  signatureDirector: ['firma-director.png', 'firma-director.jpg'],
};

@Injectable()
export class InstituteBrandingService {
  constructor(
    @InjectRepository(Institute)
    private readonly instituteRepository: Repository<Institute>,
    @InjectRepository(BrandingAudit)
    private readonly auditRepository: Repository<BrandingAudit>,
    private readonly filesService: FilesService,
  ) {}

  private normalizar(config?: BrandingConfig | null): BrandingConfig {
    const actual = config || {};
    return {
      ...DEFAULT_BRANDING_CONFIG,
      ...actual,
      watermark: { ...DEFAULT_BRANDING_CONFIG.watermark, ...(actual.watermark || {}) },
      signatures: { ...DEFAULT_BRANDING_CONFIG.signatures, ...(actual.signatures || {}) },
      applyTo: {
        officialReports: actual.applyTo?.officialReports ?? true,
        annualReports: actual.applyTo?.annualReports ?? true,
        sheets: actual.applyTo?.sheets ?? true,
        lists: actual.applyTo?.lists ?? true,
        lessonPlans: actual.applyTo?.lessonPlans ?? true,
        generatedReports: actual.applyTo?.generatedReports ?? true,
      },
    };
  }

  private soloDefinidos<T extends Record<string, unknown>>(valor: T): Partial<T> {
    return Object.fromEntries(
      Object.entries(valor).filter(([, contenido]) => contenido !== undefined),
    ) as Partial<T>;
  }

  private async verificarAcceso(
    instituteId: number,
    user: User,
    soloLectura = false,
  ): Promise<Institute> {
    const institute = await this.instituteRepository.findOne({
      where: { id: instituteId },
    });
    if (!institute) throw new NotFoundException('Institute not found');

    if (!user) throw new ForbiddenException('Authentication required');

    if (isGlobalAdmin(user)) return institute;

    if (Number(user.institute?.id) !== Number(instituteId)) {
      throw new ForbiddenException(
        'You are not allowed to access this institute branding',
      );
    }
    if (!soloLectura && user.rol !== Role.Director) {
      throw new ForbiddenException(
        'Only an administrator or the institute rector can edit branding',
      );
    }
    return institute;
  }

  private directorioLegacy(instituteId: number): string {
    return join(this.filesService.getUploadDir(), 'branding', String(instituteId));
  }

  private directorio(instituteId: number): string {
    return join(this.filesService.getUploadDir(), `inst_${instituteId}`, 'branding');
  }

  private rutaRelativa(instituteId: number, nombre: string): string {
    return `uploads/inst_${instituteId}/branding/${nombre}`;
  }

  privateExtension(tipoMime: string): string {
    return tipoMime === 'image/png' ? 'png' : 'jpg';
  }

  private nombreAsset(tipo: BrandingAssetType, extension: string): string {
    return ASSETS[tipo][extension === 'png' ? 0 : 1];
  }

  private borrarAssetsPrevios(instituteId: number, tipo: BrandingAssetType): void {
    const directorio = this.directorio(instituteId);
    ASSETS[tipo].forEach((nombre) => {
      const ruta = join(directorio, basename(nombre));
      if (existsSync(ruta)) {
        try {
          unlinkSync(ruta);
        } catch (error) {
          console.warn('No se pudo borrar asset de branding:', error);
        }
      }
    });
  }

  private dataUrl(instituteId: number, nombre: string | null | undefined): string | null {
    if (!nombre) return null;
    const base = basename(nombre);
    const nuevaRuta = join(this.directorio(instituteId), base);
    const legacyRuta = join(this.directorioLegacy(instituteId), base);
    const ruta = existsSync(nuevaRuta) ? nuevaRuta : legacyRuta;
    if (!existsSync(ruta)) return null;
    const mime = ruta.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${readFileSync(ruta).toString('base64')}`;
  }

  private async auditar(
    action: string,
    user: User,
    instituteId: number,
    detail: string,
  ): Promise<void> {
    try {
      await this.auditRepository.save(
        this.auditRepository.create({
          action,
          actorId: user?.id ?? null,
          actorRole: (user?.rol as string) ?? null,
          instituteId,
          result: 'ok',
          detail,
        }),
      );
    } catch (error) {
      // La auditoría no debe impedir guardar la identidad institucional.
      console.error('No se pudo registrar BRANDING_UPDATED:', error);
    }
  }

  private async responder(institute: Institute): Promise<BrandingResponse> {
    const config = this.normalizar(institute.brandingConfig);
    return {
      config,
      assets: {
        logo: this.dataUrl(institute.id, config.logoPath && basename(config.logoPath)),
        watermark: this.dataUrl(
          institute.id,
          config.watermark?.path && basename(config.watermark.path),
        ),
        signatureRector: this.dataUrl(
          institute.id,
          config.signatures?.rector && basename(config.signatures.rector),
        ),
        signatureDirector: this.dataUrl(
          institute.id,
          config.signatures?.director && basename(config.signatures.director),
        ),
      },
    };
  }

  async getBranding(instituteId: number, user: User): Promise<BrandingResponse> {
    const institute = await this.verificarAcceso(instituteId, user, true);
    return this.responder(institute);
  }

  /** Uso interno de los generadores: no requiere usuario ni valida permisos. */
  async resolveForRendering(instituteId?: number | null): Promise<BrandingResponse> {
    const institute = instituteId
      ? await this.instituteRepository.findOne({ where: { id: instituteId } })
      : null;
    if (!institute) {
      return {
        config: this.normalizar(),
        assets: { logo: null, watermark: null, signatureRector: null, signatureDirector: null },
      };
    }
    return this.responder(institute);
  }

  async updateBranding(
    instituteId: number,
    dto: UpdateBrandingDto,
    user: User,
  ): Promise<BrandingResponse> {
    const institute = await this.verificarAcceso(instituteId, user);
    const anterior = this.normalizar(institute.brandingConfig);
    const cambios = this.soloDefinidos(dto as unknown as Record<string, unknown>);

    const nuevo: BrandingConfig = {
      ...anterior,
      ...cambios,
      watermark: {
        ...anterior.watermark,
        ...this.soloDefinidos((dto.watermark || {}) as Record<string, unknown>),
      },
      signatures: {
        ...anterior.signatures,
        ...this.soloDefinidos((dto.signatures || {}) as Record<string, unknown>),
      },
      applyTo: {
        ...anterior.applyTo,
        ...this.soloDefinidos((dto.applyTo || {}) as Record<string, unknown>),
      },
      logoPath: anterior.logoPath,
    };
    if (nuevo.watermark) nuevo.watermark.path = anterior.watermark?.path || null;

    const modificados = Object.keys({
      ...anterior,
      ...cambios,
    }).filter(
      (clave) =>
        JSON.stringify((anterior as Record<string, unknown>)[clave]) !==
        JSON.stringify((nuevo as Record<string, unknown>)[clave]),
    );

    institute.brandingConfig = nuevo;
    await this.instituteRepository.save(institute);
    await this.auditar(
      'BRANDING_UPDATED',
      user,
      instituteId,
      modificados.length ? `fields:${modificados.join(',')}` : 'fields:none',
    );
    return this.responder(institute);
  }

  async uploadAsset(
    instituteId: number,
    tipo: BrandingAssetType,
    archivo: Express.Multer.File,
    user: User,
  ): Promise<BrandingResponse> {
    const institute = await this.verificarAcceso(instituteId, user);
    if (!archivo?.buffer) throw new BadRequestException('Image file is required');
    if (!['image/png', 'image/jpeg'].includes(archivo.mimetype)) {
      throw new BadRequestException('Only PNG or JPEG images are allowed');
    }
    if (archivo.size > 2 * 1024 * 1024) {
      throw new BadRequestException('The image must be 2 MB or smaller');
    }

    const directorio = this.directorio(instituteId);
    if (!existsSync(directorio)) mkdirSync(directorio, { recursive: true });

    const nombre = this.nombreAsset(tipo, this.privateExtension(archivo.mimetype));
    this.borrarAssetsPrevios(instituteId, tipo);
    writeFileSync(join(directorio, nombre), archivo.buffer);

    const config = this.normalizar(institute.brandingConfig);
    const ruta = this.rutaRelativa(instituteId, nombre);
    if (tipo === 'logo') config.logoPath = ruta;
    else if (tipo === 'watermark' && config.watermark) {
      config.watermark.path = ruta;
      config.watermark.mode = 'image';
    }
    else if (tipo === 'signatureRector' && config.signatures) config.signatures.rector = ruta;
    else if (tipo === 'signatureDirector' && config.signatures) config.signatures.director = ruta;

    institute.brandingConfig = config;
    await this.instituteRepository.save(institute);
    await this.auditar('BRANDING_UPDATED', user, instituteId, `asset:${tipo}`);
    return this.responder(institute);
  }

  async deleteAsset(
    instituteId: number,
    tipo: BrandingAssetType,
    user: User,
  ): Promise<BrandingResponse> {
    const institute = await this.verificarAcceso(instituteId, user);
    this.borrarAssetsPrevios(instituteId, tipo);

    const config = this.normalizar(institute.brandingConfig);
    if (tipo === 'logo') config.logoPath = null;
    else if (tipo === 'watermark' && config.watermark) {
      config.watermark.path = null;
      if (config.watermark.mode === 'image') config.watermark.mode = 'none';
    }
    else if (tipo === 'signatureRector' && config.signatures) config.signatures.rector = null;
    else if (tipo === 'signatureDirector' && config.signatures) config.signatures.director = null;

    institute.brandingConfig = config;
    await this.instituteRepository.save(institute);
    await this.auditar('BRANDING_UPDATED', user, instituteId, `asset-removed:${tipo}`);
    return this.responder(institute);
  }
}
