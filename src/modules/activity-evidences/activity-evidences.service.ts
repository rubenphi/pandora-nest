import {
	Injectable,
	InternalServerErrorException,
	NotFoundException,
	BadRequestException,
	ForbiddenException,
	Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { ActivityEvidence } from './activity-evidence.entity';
import { Activity } from '../activities/activity.entity';
import { Grade } from '../grades/grade.entity';
import { StudentCriterionScore } from '../student-criterion-scores/student-criterion-score.entity';
import { Invitation } from '../invitations/invitation.entity';
import { User } from '../users/user.entity';
import { Group } from '../groups/group.entity';
import { UserToGroup } from '../users/userToGroup.entity';
import { InvitationsService } from '../invitations/invitations.service';
import { InvitationScope } from '../invitations/invitation-scopes';
import { Role } from '../auth/roles.decorator';
import { PDFDocument } from 'pdf-lib';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
	getUploadsDir,
	getInstituteUploadsDir,
	getStructuredUploadsDir,
} from '../../common/utils/paths.util';
import { CloudStorageService } from '../../common/services/cloud-storage.service';

@Injectable()
export class ActivityEvidencesService {
	private readonly uploadDir = getUploadsDir();

	constructor(
		@InjectRepository(ActivityEvidence)
		private readonly evidenceRepository: Repository<ActivityEvidence>,
		@InjectRepository(Activity)
		private readonly activityRepository: Repository<Activity>,
		@InjectRepository(Grade)
		private readonly gradeRepository: Repository<Grade>,
		@InjectRepository(StudentCriterionScore)
		private readonly studentCriterionScoreRepository: Repository<StudentCriterionScore>,
		@InjectRepository(Invitation)
		private readonly invitationRepository: Repository<Invitation>,
		@InjectRepository(User)
		private readonly userRepository: Repository<User>,
		@InjectRepository(Group)
		private readonly groupRepository: Repository<Group>,
		@InjectRepository(UserToGroup)
		private readonly userToGroupRepository: Repository<UserToGroup>,
		private readonly invitationsService: InvitationsService,
		@Optional() private readonly cloudStorage?: CloudStorageService,
	) {
		if (!fs.existsSync(this.uploadDir)) {
			fs.mkdirSync(this.uploadDir, { recursive: true });
		}
	}

	/** El código se comprueba antes y se consume después de la operación. */
	private async consumirCodigoEvidencia(
		authCode: string | undefined,
		actor: User | undefined,
		activityId: number,
		instituteId: number | undefined,
		scope: InvitationScope,
	): Promise<void> {
		if (!authCode || !authCode.trim()) return;
		await this.invitationsService.consumeOrFail(
			{
				code: authCode.trim(),
				scope,
				instituteId,
				targetId: String(activityId),
			},
			actor,
		);
	}

	async processAndSaveEvidence(
		files: Express.Multer.File[],
		studentId: number,
		activityId: number,
		instituteId: number,
		actor?: User,
		authCode?: string,
	): Promise<ActivityEvidence> {
		const results = await this.processAndSaveEvidenceForStudents(
			files,
			[studentId],
			activityId,
			instituteId,
			actor,
			authCode,
		);
		return results[0];
	}

	async processAndSaveEvidenceForStudents(
		files: Express.Multer.File[],
		studentIds: number[],
		activityId: number,
		instituteId: number,
		actor?: User,
		authCode?: string,
	): Promise<ActivityEvidence[]> {
		if (!files || files.length === 0) {
			throw new InternalServerErrorException(
				'No se han proporcionado archivos para la evidencia.',
			);
		}

		const activity = await this.activityRepository.findOne({
			where: { id: activityId },
			relations: ['lesson', 'lesson.course'],
		});

		if (!activity) {
			throw new NotFoundException(
				`Actividad con ID ${activityId} no encontrada.`,
			);
		}

		const isStaff =
			actor &&
			[Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator, Role.Teacher].includes(
				actor.rol as Role,
			);

		if (!isStaff && actor) {
			// 1. Verificación de cierre manual de la actividad
			if (activity.isClosed) {
				throw new BadRequestException(
					'La actividad ha sido cerrada por el docente. No se permiten nuevas entregas ni modificaciones de evidencias.',
				);
			}

			// 2. Verificación de modalidad (Grupal vs Individual)
			if (activity.activityType === 'group') {
				const courseId = activity.lesson?.course?.id;
				const userGroups = await this.userToGroupRepository.find({
					where: { user: { id: actor.id }, active: true },
					relations: [
						'group',
						'group.course',
						'group.usersToGroup',
						'group.usersToGroup.user',
					],
				});

				const matchingUtg = userGroups.find(
					(utg) =>
						utg.group &&
						(!courseId || utg.group.course?.id === courseId) &&
						utg.group.active,
				);

				if (matchingUtg && matchingUtg.group) {
					const memberIds = (matchingUtg.group.usersToGroup || [])
						.filter((m) => m.active && m.user)
						.map((m) => m.user.id);
					if (!memberIds.includes(actor.id)) {
						memberIds.push(actor.id);
					}
					studentIds = memberIds;
				} else {
					studentIds = [actor.id];
				}
			} else {
				// Actividad individual: únicamente se sube para el propio estudiante
				studentIds = [actor.id];
			}

			// 3. Verificación de calificación existente y autorización
			const existingGrades = await this.gradeRepository.find({
				where: {
					gradableId: activityId,
					gradableType: 'activity',
					user: { id: In(studentIds) },
				},
			});
			const hasNumericGrade = existingGrades.some(
				(g) => g.grade !== null && g.grade !== undefined,
			);

			const existingScoresCount =
				await this.studentCriterionScoreRepository.count({
					where: {
						activity: { id: activityId },
						student: { id: In(studentIds) },
					},
				});

			const isAlreadyGraded = hasNumericGrade || existingScoresCount > 0;

			if (isAlreadyGraded) {
				if (!authCode || !authCode.trim()) {
					throw new BadRequestException(
						'Esta actividad ya cuenta con calificación registrada. Para realizar correcciones o resubir evidencias, debes ingresar un código de autorización válido proporcionado por tu docente.',
					);
				}

				const comprobado = await this.invitationsService.checkCode(
					{
						code: authCode.trim(),
						scope: InvitationScope.EvidenceUpload,
						instituteId,
						targetId: String(activityId),
					},
					actor,
				);
				if (!comprobado.valid) {
					throw new BadRequestException(
						'El código de autorización no es válido, ha expirado o ya fue usado.',
					);
				}
			}
		}

		if (!studentIds || studentIds.length === 0) {
			throw new BadRequestException(
				'Se debe especificar al menos un estudiante.',
			);
		}

		try {
			const activityRow = await this.activityRepository.findOne({
				where: { id: activityId },
				relations: ['lesson'],
			});
			const activityYear = Number(
				activityRow?.lesson?.year || new Date().getFullYear(),
			);

			// Si es un anexo único y NO es una imagen (ej. Word, Excel, PowerPoint, ZIP, o PDF individual)
			// se preserva en su formato nativo original sin convertir ni forzar a PDF
			const firstFile = files[0];
			const firstExt = path.extname(firstFile.originalname).toLowerCase();
			const isImage = ['.jpg', '.jpeg', '.png'].includes(firstExt);

			if (files.length === 1 && !isImage) {
				let fileBuffer: Buffer;
				if (firstFile.buffer) {
					fileBuffer = firstFile.buffer;
				} else if (firstFile.path && fs.existsSync(firstFile.path)) {
					fileBuffer = fs.readFileSync(firstFile.path);
				} else {
					throw new InternalServerErrorException(
						'No se pudo leer el archivo adjunto.',
					);
				}

				if (firstFile.path && fs.existsSync(firstFile.path)) {
					try {
						fs.unlinkSync(firstFile.path);
					} catch (e) {
						console.error(`Could not delete temp file ${firstFile.path}:`, e);
					}
				}

				const shortHash = createHash('sha256')
					.update(fileBuffer)
					.digest('hex')
					.slice(0, 8);
				const finalFilename =
					studentIds.length > 1
						? `act${activityId}_shared_${Date.now()}_${shortHash}${firstExt}`
						: `act${activityId}_stu${studentIds[0]}_${Date.now()}_${shortHash}${firstExt}`;
				const relPath = `inst_${instituteId}/${activityYear}/evidences/${finalFilename}`;
				if (this.cloudStorage?.isGcsEnabled()) {
					await this.cloudStorage.uploadBuffer(
						relPath,
						fileBuffer,
						firstFile.mimetype || 'application/octet-stream',
					);
				} else {
					const targetDir = getStructuredUploadsDir({
						instituteId,
						year: activityYear,
						moduleName: 'evidences',
					});
					fs.writeFileSync(path.join(targetDir, finalFilename), fileBuffer);
				}

				const relativeUrl = `files/uploads/${relPath}`;
				const savedEvidences: ActivityEvidence[] = [];

				for (const sId of studentIds) {
					let evidence = await this.evidenceRepository.findOne({
						where: { studentId: sId, activityId },
					});

					if (evidence) {
						if (
							evidence.pdfUrl &&
							evidence.pdfUrl !== 'PHYSICAL' &&
							evidence.pdfUrl !== relativeUrl
						) {
							const countUsingOld = await this.evidenceRepository.count({
								where: { pdfUrl: evidence.pdfUrl },
							});
							if (countUsingOld <= 1) {
								const oldFileName = path.basename(evidence.pdfUrl);
								const oldFilePath = path.join(this.uploadDir, oldFileName);
								if (fs.existsSync(oldFilePath)) {
									try {
										fs.unlinkSync(oldFilePath);
									} catch (e) {
										console.error(`Error deleting old evidence file:`, e);
									}
								}
							}
						}

						evidence.pdfUrl = relativeUrl;
						evidence.filename = firstFile.originalname;
						evidence.createdAt = new Date();
					} else {
						evidence = this.evidenceRepository.create({
							studentId: sId,
							activityId,
							instituteId,
							pdfUrl: relativeUrl,
							filename: firstFile.originalname,
						});
					}

					const saved = await this.evidenceRepository.save(evidence);
					savedEvidences.push(saved);
				}

				await this.consumirCodigoEvidencia(
				authCode,
				actor,
				activityId,
				instituteId,
				InvitationScope.EvidenceUpload,
			);
			return savedEvidences;
			}

			// Para múltiples fotos / imágenes: se compilan en un documento PDF unificado
			const mergedPdf = await PDFDocument.create();

			for (const file of files) {
				const ext = path.extname(file.originalname).toLowerCase();
				let fileBuffer: Buffer;

				if (file.buffer) {
					fileBuffer = file.buffer;
				} else if (file.path && fs.existsSync(file.path)) {
					fileBuffer = fs.readFileSync(file.path);
				} else {
					continue;
				}

				try {
					if (ext === '.pdf') {
						const srcPdf = await PDFDocument.load(fileBuffer);
						const copiedPages = await mergedPdf.copyPages(
							srcPdf,
							srcPdf.getPageIndices(),
						);
						copiedPages.forEach((page) => mergedPdf.addPage(page));
					} else if (['.jpg', '.jpeg', '.png'].includes(ext)) {
						let embeddedImage;
						if (ext === '.png') {
							embeddedImage = await mergedPdf.embedPng(fileBuffer);
						} else {
							embeddedImage = await mergedPdf.embedJpg(fileBuffer);
						}

						const page = mergedPdf.addPage([
							embeddedImage.width,
							embeddedImage.height,
						]);
						page.drawImage(embeddedImage, {
							x: 0,
							y: 0,
							width: embeddedImage.width,
							height: embeddedImage.height,
						});
					} else {
						const page = mergedPdf.addPage([595.28, 841.89]);
						page.drawText(`Archivo adjunto: ${file.originalname}`, {
							x: 50,
							y: 750,
							size: 16,
						});
					}
				} catch (fileErr) {
					console.error(`Error processing file ${file.originalname}:`, fileErr);
				} finally {
					// Clean up original temporary file on disk if it was stored by multer diskStorage
					if (file.path && fs.existsSync(file.path)) {
						try {
							fs.unlinkSync(file.path);
						} catch (e) {
							console.error(`Could not delete temp file ${file.path}:`, e);
						}
					}
				}
			}

			const pdfBytes = await mergedPdf.save();
			const pdfBuffer = Buffer.from(pdfBytes);
			const shortHash = createHash('sha256')
				.update(pdfBuffer)
				.digest('hex')
				.slice(0, 8);
			const finalFilename =
				studentIds.length > 1
					? `act${activityId}_shared_${Date.now()}_${shortHash}.pdf`
					: `act${activityId}_stu${studentIds[0]}_${Date.now()}_${shortHash}.pdf`;
			const relPath = `inst_${instituteId}/${activityYear}/evidences/${finalFilename}`;
			if (this.cloudStorage?.isGcsEnabled()) {
				await this.cloudStorage.uploadBuffer(
					relPath,
					pdfBuffer,
					'application/pdf',
				);
			} else {
				const targetDir = getStructuredUploadsDir({
					instituteId,
					year: activityYear,
					moduleName: 'evidences',
				});
				fs.writeFileSync(path.join(targetDir, finalFilename), pdfBuffer);
			}

			const relativeUrl = `files/uploads/${relPath}`;
			const savedEvidences: ActivityEvidence[] = [];

			for (const sId of studentIds) {
				let evidence = await this.evidenceRepository.findOne({
					where: { studentId: sId, activityId },
				});

				if (evidence) {
					// If the student previously had an individual or old file, check if others still use it
					if (
						evidence.pdfUrl &&
						evidence.pdfUrl !== 'PHYSICAL' &&
						evidence.pdfUrl !== relativeUrl
					) {
						const countUsingOld = await this.evidenceRepository.count({
							where: { pdfUrl: evidence.pdfUrl },
						});
						if (countUsingOld <= 1) {
							const oldFileName = path.basename(evidence.pdfUrl);
							const oldFilePath = path.join(this.uploadDir, oldFileName);
							if (fs.existsSync(oldFilePath)) {
								try {
									fs.unlinkSync(oldFilePath);
								} catch (e) {
									console.error(`Error deleting old evidence PDF:`, e);
								}
							}
						}
					}

					evidence.pdfUrl = relativeUrl;
					evidence.filename =
						files.length === 1 ? files[0].originalname : finalFilename;
					evidence.createdAt = new Date();
				} else {
					evidence = this.evidenceRepository.create({
						studentId: sId,
						activityId,
						instituteId,
						pdfUrl: relativeUrl,
						filename:
							files.length === 1 ? files[0].originalname : finalFilename,
					});
				}

				const saved = await this.evidenceRepository.save(evidence);
				savedEvidences.push(saved);
			}

			await this.consumirCodigoEvidencia(
				authCode,
				actor,
				activityId,
				instituteId,
				InvitationScope.EvidenceUpload,
			);
			return savedEvidences;
		} catch (error) {
			console.error('Error in processAndSaveEvidenceForStudents:', error);
			throw new InternalServerErrorException(
				'Error procesando y guardando la evidencia en PDF.',
			);
		}
	}

	async findByActivity(activityId: number): Promise<ActivityEvidence[]> {
		return await this.evidenceRepository.find({
			where: { activityId },
			relations: ['student'],
		});
	}

	async markPhysicalDelivery(
		studentId: number,
		activityId: number,
		instituteId: number,
		delivered: boolean,
		sharedToken?: string,
	): Promise<{ delivered: boolean; evidence?: ActivityEvidence }> {
		const existing = await this.evidenceRepository.findOne({
			where: { studentId, activityId },
		});

		const pdfUrlValue = sharedToken
			? `PHYSICAL_GROUP_${sharedToken}`
			: 'PHYSICAL';
		const filenameValue = sharedToken
			? 'Entrega física en equipo'
			: 'Entrega en físico';

		if (delivered) {
			if (existing) {
				if (existing.pdfUrl.startsWith('PHYSICAL')) {
					existing.pdfUrl = pdfUrlValue;
					existing.filename = filenameValue;
					const updated = await this.evidenceRepository.save(existing);
					return { delivered: true, evidence: updated };
				}
				return { delivered: true, evidence: existing };
			}
			const newEvidence = this.evidenceRepository.create({
				studentId,
				activityId,
				instituteId,
				pdfUrl: pdfUrlValue,
				filename: filenameValue,
			});
			const saved = await this.evidenceRepository.save(newEvidence);
			return { delivered: true, evidence: saved };
		} else {
			if (existing && existing.pdfUrl.startsWith('PHYSICAL')) {
				await this.evidenceRepository.remove(existing);
			}
			return { delivered: false };
		}
	}

	async markBulkPhysicalDelivery(
		studentIds: number[],
		activityId: number,
		instituteId: number,
		delivered: boolean,
		isGroup: boolean = false,
		customSharedToken?: string,
	): Promise<{
		success: boolean;
		count: number;
		evidences: ActivityEvidence[];
	}> {
		let count = 0;
		const sharedToken =
			customSharedToken ||
			(isGroup && studentIds.length > 0
				? `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
				: undefined);
		const evidences: ActivityEvidence[] = [];

		for (const studentId of studentIds) {
			const res = await this.markPhysicalDelivery(
				studentId,
				activityId,
				instituteId,
				delivered,
				sharedToken,
			);
			if (res.evidence) {
				evidences.push(res.evidence);
			}
			count++;
		}
		return { success: true, count, evidences };
	}

	async findByStudentAndActivity(
		studentId: number,
		activityId: number,
	): Promise<ActivityEvidence> {
		return await this.evidenceRepository.findOne({
			where: { studentId, activityId },
		});
	}

	async deleteEvidence(
		id: number,
		deleteShared: boolean = false,
		actor?: User,
		authCode?: string,
	): Promise<{ success: boolean; deletedCount: number }> {
		const evidence = await this.evidenceRepository.findOne({ where: { id } });
		if (!evidence) {
			throw new NotFoundException(`Evidencia con ID ${id} no encontrada.`);
		}

		const isStaff =
			actor &&
			[Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator, Role.Teacher].includes(
				actor.rol as Role,
			);

		if (!isStaff && actor) {
			const activity = await this.activityRepository.findOne({
				where: { id: evidence.activityId },
				relations: ['lesson', 'lesson.course'],
			});

			if (activity?.isClosed) {
				throw new BadRequestException(
					'La actividad se encuentra cerrada por el docente. No es posible eliminar evidencias.',
				);
			}

			// Validar pertenencia: sólo puede eliminar su propia evidencia o la de su grupo
			if (evidence.studentId !== actor.id) {
				let belongsToMyGroup = false;
				if (activity?.activityType === 'group') {
					const courseId = activity.lesson?.course?.id;
					const userGroups = await this.userToGroupRepository.find({
						where: { user: { id: actor.id }, active: true },
						relations: [
							'group',
							'group.course',
							'group.usersToGroup',
							'group.usersToGroup.user',
						],
					});
					const matchingUtg = userGroups.find(
						(utg) =>
							utg.group &&
							(!courseId || utg.group.course?.id === courseId) &&
							utg.group.active,
					);
					const memberIds = (matchingUtg?.group?.usersToGroup || [])
						.filter((m) => m.active && m.user)
						.map((m) => m.user.id);
					belongsToMyGroup = memberIds.includes(evidence.studentId);
				}

				if (!belongsToMyGroup) {
					throw new ForbiddenException(
						'No tienes permisos para eliminar la evidencia de otro estudiante.',
					);
				}
			}

			// Validar si ya tiene calificación
			const existingGrades = await this.gradeRepository.find({
				where: {
					gradableId: evidence.activityId,
					gradableType: 'activity',
					user: { id: evidence.studentId },
				},
			});
			const hasNumericGrade = existingGrades.some(
				(g) => g.grade !== null && g.grade !== undefined,
			);
			const existingScoresCount =
				await this.studentCriterionScoreRepository.count({
					where: {
						activity: { id: evidence.activityId },
						student: { id: evidence.studentId },
					},
				});

			if (hasNumericGrade || existingScoresCount > 0) {
				if (!authCode || !authCode.trim()) {
					throw new BadRequestException(
						'Esta actividad ya cuenta con calificación registrada. Se requiere un código de autorización válido para retirar la evidencia.',
					);
				}
				const comprobado = await this.invitationsService.checkCode(
					{
						code: authCode.trim(),
						scope: InvitationScope.EvidenceDelete,
						instituteId: evidence.instituteId || actor?.institute?.id,
						targetId: String(evidence.activityId),
					},
					actor,
				);
				if (!comprobado.valid) {
					throw new BadRequestException(
						'El código de autorización no es válido, ha expirado o ya fue usado.',
					);
				}
			}
		}

		const isPhysical = evidence.pdfUrl.startsWith('PHYSICAL');
		const pdfUrl = evidence.pdfUrl;
		const activityId = evidence.activityId;

		if (deleteShared && pdfUrl) {
			// Find all evidences in this activity that share the same pdfUrl
			const sharedEvidences = await this.evidenceRepository.find({
				where: { pdfUrl, activityId },
			});

			if (!isPhysical) {
				const filename = path.basename(pdfUrl);
				const filePath = path.join(this.uploadDir, filename);
				if (fs.existsSync(filePath)) {
					try {
						fs.unlinkSync(filePath);
					} catch (e) {
						console.error(
							`Error deleting shared evidence file: ${filePath}`,
							e,
						);
					}
				}
			}

			await this.evidenceRepository.remove(sharedEvidences);
			await this.consumirCodigoEvidencia(
				authCode,
				actor,
				evidence.activityId,
				evidence.instituteId || actor?.institute?.id,
				InvitationScope.EvidenceDelete,
			);
			return { success: true, deletedCount: sharedEvidences.length };
		} else {
			// Delete only this single evidence record
			if (!isPhysical && pdfUrl) {
				const countUsingFile = await this.evidenceRepository.count({
					where: { pdfUrl },
				});

				// Only remove from disk if this was the only record referencing it
				if (countUsingFile <= 1) {
					const filename = path.basename(pdfUrl);
					const filePath = path.join(this.uploadDir, filename);
					if (fs.existsSync(filePath)) {
						try {
							fs.unlinkSync(filePath);
						} catch (e) {
							console.error(`Error deleting evidence file: ${filePath}`, e);
						}
					}
				}
			}

			await this.evidenceRepository.remove(evidence);
			await this.consumirCodigoEvidencia(
				authCode,
				actor,
				evidence.activityId,
				evidence.instituteId || actor?.institute?.id,
				InvitationScope.EvidenceDelete,
			);
			return { success: true, deletedCount: 1 };
		}
	}

	async getActivityDeliveryStatus(activityId: number, actor: User) {
		const activity = await this.activityRepository.findOne({
			where: { id: activityId },
			relations: ['lesson', 'lesson.course'],
		});
		if (!activity) {
			throw new NotFoundException(
				`Actividad con ID ${activityId} no encontrada.`,
			);
		}

		const isStaff =
			actor &&
			[Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator, Role.Teacher].includes(
				actor.rol as Role,
			);

		let hasGrade = false;
		let currentGrade: number | null = null;
		let defaultGroup: any = null;
		let groupMembers: any[] = [];

		if (actor) {
			const grades = await this.gradeRepository.find({
				where: {
					gradableId: activityId,
					gradableType: 'activity',
					user: { id: actor.id },
				},
			});
			const validGrade = grades.find(
				(g) => g.grade !== null && g.grade !== undefined,
			);
			if (validGrade) {
				hasGrade = true;
				currentGrade = validGrade.grade;
			} else {
				const scoresCount = await this.studentCriterionScoreRepository.count({
					where: {
						activity: { id: activityId },
						student: { id: actor.id },
					},
				});
				hasGrade = scoresCount > 0;
			}

			const courseId = activity.lesson?.course?.id;
			if (courseId) {
				const utgs = await this.userToGroupRepository.find({
					where: { user: { id: actor.id }, active: true },
					relations: [
						'group',
						'group.course',
						'group.usersToGroup',
						'group.usersToGroup.user',
					],
				});
				const match = utgs.find(
					(u) => u.group && u.group.course?.id === courseId && u.group.active,
				);
				if (match?.group) {
					defaultGroup = {
						id: match.group.id,
						name: match.group.name,
					};
					groupMembers = (match.group.usersToGroup || [])
						.filter((m) => m.active && m.user)
						.map((m) => ({
							id: m.user.id,
							name: m.user.name,
							lastName: m.user.lastName,
						}));
				}
			}
		}

		const isClosed = !!activity.isClosed;
		const activityType = activity.activityType || 'individual';
		const canUpload = isStaff || (!isClosed && !hasGrade);

		return {
			activityId,
			isClosed,
			activityType,
			hasGrade,
			grade: currentGrade,
			canUpload,
			isStaff: !!isStaff,
			defaultGroup,
			groupMembers,
		};
	}
}
