import { Activity } from '../modules/activities/activity.entity';
import { ActivityEvidence } from '../modules/activity-evidences/activity-evidence.entity';
import { Answer } from '../modules/answers/answer.entity';
import { Area } from '../modules/areas/area.entity';
import { AttendanceRecord } from '../modules/attendance/attendance-record.entity';
import { AttendanceSession } from '../modules/attendance/attendance-session.entity';
import { CourseAreaTeacher } from '../modules/courses/course-area-teacher.entity';
import { CourseArea } from '../modules/courses/course-area.entity';
import { CourseAreaWeeklyHours } from '../modules/courses/course-area-weekly-hours.entity';
import { Course } from '../modules/courses/course.entity';
import { ElectionBallot } from '../modules/elections/entities/election-ballot.entity';
import { ElectionCandidate } from '../modules/elections/entities/election-candidate.entity';
import { ElectionVoterRegistry } from '../modules/elections/entities/election-voter-registry.entity';
import { Election } from '../modules/elections/entities/election.entity';
import { GovernanceRoleCatalog } from '../modules/elections/entities/governance-role-catalog.entity';
import { StudentGovernanceRole } from '../modules/elections/entities/student-governance-role.entity';
import { EducationGradeLevel } from '../modules/education-levels/education-grade-level.entity';
import { EducationLevel } from '../modules/education-levels/education-level.entity';
import { Criterion } from '../modules/criteria/criterion.entity';
import { Grade } from '../modules/grades/grade.entity';
import { Group } from '../modules/groups/group.entity';
import { Institute } from '../modules/institutes/institute.entity';
import { BrandingAudit } from '../modules/institutes/branding-audit.entity';
import { Invitation } from '../modules/invitations/invitation.entity';
import { InvitationAudit } from '../modules/invitations/invitation-audit.entity';
import { FixedOrderGrant } from '../modules/invitations/fixed-order-grant.entity';
import { LessonItem } from '../modules/lesson-items/lesson-item.entity';
import { Lesson } from '../modules/lessons/lesson.entity';
import { LessonPlan } from '../modules/lesson-plans/lesson-plan.entity';
import { LessonPlanTemplate } from '../modules/lesson-plans/lesson-plan-template.entity';
import { Material } from '../modules/materials/material.entity';
import { Observation } from '../modules/observations/observation.entity';
import { ObservationDescargo } from '../modules/observations/descargo.entity';
import { Option } from '../modules/options/option.entity';
import { Period } from '../modules/periods/period.entity';
import { PeriodDeadline } from '../modules/period-reports/entities/period-deadline.entity';
import { PeriodReportSheet } from '../modules/period-reports/entities/period-report-sheet.entity';
import { PeriodReportSheetStudent } from '../modules/period-reports/entities/period-report-sheet-student.entity';
import { PeriodOfficialReport } from '../modules/period-reports/entities/period-official-report.entity';
import { PeriodReportAudit } from '../modules/period-reports/entities/period-report-audit.entity';
import { PeriodReportUnlockGrant } from '../modules/period-reports/entities/period-report-unlock-grant.entity';
import { ReportCodeBank } from '../modules/period-reports/entities/report-code-bank.entity';
import { PollOption } from '../modules/polls/poll-option.entity';
import { PollVote } from '../modules/polls/poll-vote.entity';
import { Poll } from '../modules/polls/poll.entity';
import { Question } from '../modules/questions/question.entity';
import { Quiz } from '../modules/quizzes/quiz.entity';
import { QuizScan } from '../modules/quizzes/quiz-scan.entity';
import { ReinforcementGradableItem } from '../modules/reinforcement/reinforcement-gradable-item.entity';
import { Reinforcement } from '../modules/reinforcement/reinforcement.entity';
import { Sede } from '../modules/sedes/sede.entity';
import { StudentCriterionPermission } from '../modules/student-criterion-scores/student-criterion-permission.entity';
import { StudentCriterionScore } from '../modules/student-criterion-scores/student-criterion-score.entity';
import { SurveyResponse } from '../modules/surveys/survey-response.entity';
import { SurveySession } from '../modules/surveys/survey-session.entity';
import { SurveyTemplate } from '../modules/surveys/survey-template.entity';
import { User } from '../modules/users/user.entity';
import { InstituteSubscription } from '../modules/subscriptions/entities/institute-subscription.entity';
import { PromoCode } from '../modules/subscriptions/entities/promo-code.entity';
import { PromoCodeRedemption } from '../modules/subscriptions/entities/promo-code-redemption.entity';
import { PaymentTransaction } from '../modules/subscriptions/entities/payment-transaction.entity';
import { UserGuardian } from '../modules/users/user-guardian.entity';
import { UserToCourse } from '../modules/users/userToCourse.entity';
import { UserToGroup } from '../modules/users/userToGroup.entity';
import { SyncOutbox } from '../modules/sync/entities/sync-outbox.entity';
import { SyncState } from '../modules/sync/entities/sync-state.entity';
import { SyncFileManifest } from '../modules/sync/entities/sync-file-manifest.entity';

export const entities = [
	Activity,
	ActivityEvidence,
	Answer,
	Area,
	AttendanceRecord,
	AttendanceSession,
	CourseAreaTeacher,
	CourseArea,
	CourseAreaWeeklyHours,
	Course,
	EducationGradeLevel,
	EducationLevel,
	Criterion,
	Grade,
	Group,
	Institute,
	BrandingAudit,
	Invitation,
	InvitationAudit,
	FixedOrderGrant,
	LessonItem,
	Lesson,
	LessonPlan,
	LessonPlanTemplate,
	Material,
	Observation,
	ObservationDescargo,
	Option,
	Period,
	PeriodDeadline,
	PeriodReportSheet,
	PeriodReportSheetStudent,
	PeriodOfficialReport,
	PeriodReportAudit,
	PeriodReportUnlockGrant,
	ReportCodeBank,
	PollOption,
	PollVote,
	Poll,
	Question,
	Quiz,
	QuizScan,
	ReinforcementGradableItem,
	Reinforcement,
	Sede,
	StudentCriterionPermission,
	StudentCriterionScore,
	SurveyResponse,
	SurveySession,
	SurveyTemplate,
	User,
	UserGuardian,
	UserToCourse,
	UserToGroup,
	GovernanceRoleCatalog,
	Election,
	ElectionCandidate,
	ElectionVoterRegistry,
	ElectionBallot,
	StudentGovernanceRole,
	SyncOutbox,
	SyncState,
	SyncFileManifest,
	InstituteSubscription,
	PromoCode,
	PromoCodeRedemption,
	PaymentTransaction,
];

