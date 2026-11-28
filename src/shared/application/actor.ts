/** هوية منفّذ العملية. قبل وجود الحسابات (المرحلة 2) يُستخدم SYSTEM_ACTOR فقط. */
export interface ActorContext {
  actorId: string | null;
  actorLabel: string;
  actorRole: string | null;
  serviceId: string | null;
}
export const SYSTEM_ACTOR: ActorContext = { actorId: null, actorLabel: 'system', actorRole: null, serviceId: null };
