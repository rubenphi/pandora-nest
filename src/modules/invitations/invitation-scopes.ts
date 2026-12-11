import { Role } from '../auth/roles.decorator';

/** Alcances permitidos para un código de autorización (plan 22). */
export enum InvitationScope {
  FixedOptionOrder = 'fixed_option_order',
  StudentRegistration = 'student_registration',
  EvidenceUpload = 'evidence_upload',
  EvidenceDelete = 'evidence_delete',
  ObservationAppeal = 'observation_appeal',
  GroupJoin = 'group_join',
  InstituteReassign = 'institute_reassign',
  GradesReportUnlock = 'grades_report_unlock',
  CodeBankEdit = 'code_bank_edit',
}

export interface InvitationScopeDefinition {
  label: string;
  allowedRoles: Role[];
  validityHours: number;
}

const STAFF = [Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator];
// El administrador puede emitir cualquier alcance, incluidos los operativos del docente.
const TEACHER_AND_ADMIN = [Role.SuperAdmin, Role.Admin, Role.Teacher];

export const INVITATION_SCOPE_DEFINITIONS: Record<
  InvitationScope,
  InvitationScopeDefinition
> = {
  [InvitationScope.FixedOptionOrder]: {
    label: 'Orden fijo de opciones',
    allowedRoles: TEACHER_AND_ADMIN,
    validityHours: 2,
  },
  [InvitationScope.StudentRegistration]: {
    label: 'Registro de estudiantes',
    allowedRoles: STAFF,
    validityHours: 24,
  },
  [InvitationScope.EvidenceUpload]: {
    label: 'Subir evidencia calificada',
    allowedRoles: TEACHER_AND_ADMIN,
    validityHours: 24,
  },
  [InvitationScope.EvidenceDelete]: {
    label: 'Borrar evidencia calificada',
    allowedRoles: TEACHER_AND_ADMIN,
    validityHours: 24,
  },
  [InvitationScope.ObservationAppeal]: {
    label: 'Descargo de observación',
    allowedRoles: TEACHER_AND_ADMIN,
    validityHours: 24,
  },
  [InvitationScope.GroupJoin]: {
    label: 'Unirse o cambiar de grupo',
    allowedRoles: [...STAFF, Role.Teacher],
    validityHours: 24,
  },
  [InvitationScope.InstituteReassign]: {
    label: 'Reasignar instituto',
    allowedRoles: [Role.SuperAdmin, Role.Admin, Role.Director],
    validityHours: 24,
  },
  [InvitationScope.GradesReportUnlock]: {
    label: 'Desbloqueo de notas y reportes',
    allowedRoles: STAFF,
    validityHours: 2,
  },
  [InvitationScope.CodeBankEdit]: {
    label: 'Edición de banco de códigos cerrado',
    allowedRoles: STAFF,
    validityHours: 2,
  },
};

export const INVITATION_SCOPES = Object.values(InvitationScope);

export function isInvitationScope(value: unknown): value is InvitationScope {
  return INVITATION_SCOPES.includes(value as InvitationScope);
}

export function validityHoursFor(scope: InvitationScope): number {
  return INVITATION_SCOPE_DEFINITIONS[scope]?.validityHours ?? 24;
}

export function canGenerateScope(scope: InvitationScope, role: string): boolean {
  const definition = INVITATION_SCOPE_DEFINITIONS[scope];
  return Boolean(definition?.allowedRoles.includes(role as Role));
}
