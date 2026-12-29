import type { PoolClient } from 'pg';

export interface NotificationMessage {
  recipientUserId: string;
  type: string;
  title: string;
  body: string;
  linkPath?: string | null;
}

/**
 * Pluggable notification interface so Email or WhatsApp providers
 * can be added later without modifying workflow logic.
 */
export interface NotificationProvider {
  readonly channel: 'in_app' | 'email' | 'whatsapp';
  send(client: PoolClient, msg: NotificationMessage): Promise<void>;
}

export class InAppNotificationProvider implements NotificationProvider {
  public readonly channel = 'in_app' as const;

  async send(client: PoolClient, msg: NotificationMessage): Promise<void> {
    await client.query(
      `INSERT INTO notifications
         (recipient_user_id, type, title, body, link_path, channel, delivery_status)
       VALUES ($1, $2, $3, $4, $5, 'in_app', 'sent')`,
      [msg.recipientUserId, msg.type, msg.title, msg.body, msg.linkPath ?? null],
    );
  }
}

export const defaultNotificationProvider: NotificationProvider = new InAppNotificationProvider();
