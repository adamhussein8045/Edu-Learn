export type MessageDeliveryStatus = 'sent' | 'delivered' | 'read';

export interface MessageReceiptEntry {
  userId: string;
  fullName?: string;
  avatarUrl?: string | null;
  role?: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export interface MessageReceiptSummary {
  status: MessageDeliveryStatus;
  totalRecipients: number;
  deliveredCount: number;
  readCount: number;
  deliveredAt: string | null;
  readAt: string | null;
}

export interface ChatParticipant {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  role: string;
  memberRole: 'owner' | 'admin' | 'member';
  isOnline: boolean;
  lastSeenAt: string | null;
}

export interface ChatConversation {
  conversationId: string;
  type: 'direct' | 'group';
  title: string;
  avatarUrl: string | null;
  peerId: string | null;
  peerName: string;
  peerAvatar: string | null;
  peerOnline: boolean;
  peerLastSeenAt: string | null;
  participants: ChatParticipant[];
  lastMessage: string | null;
  lastMessageDeleted: boolean;
  lastMessageEdited: boolean;
  lastMessageSenderId: string | null;
  lastMessageAt: string | null;
  lastMessageStatus: MessageDeliveryStatus | null;
  unreadCount: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string | null;
  body: string;
  wasFiltered: boolean;
  isEdited: boolean;
  editedAt: string | null;
  deletedForEveryone: boolean;
  deletedAt: string | null;
  createdAt: string;
  receiptSummary: MessageReceiptSummary;
}

export interface MessageInfoResponse {
  message: ChatMessage;
  conversationType: 'direct' | 'group';
  conversationTitle: string;
  receipts: MessageReceiptEntry[];
}

/**
 * Pure WhatsApp-style aggregate status computation from recipient receipt records.
 * Never fakes delivery or read status: relies strictly on actual DB timestamps.
 */
export function computeMessageReceiptSummary(
  recipientReceipts: Array<{ deliveredAt: string | null; readAt: string | null }>
): MessageReceiptSummary {
  const totalRecipients = recipientReceipts.length;
  if (totalRecipients === 0) {
    return {
      status: 'sent',
      totalRecipients: 0,
      deliveredCount: 0,
      readCount: 0,
      deliveredAt: null,
      readAt: null,
    };
  }

  let deliveredCount = 0;
  let readCount = 0;
  let earliestDeliveredAt: string | null = null;
  let latestReadAt: string | null = null;

  for (const r of recipientReceipts) {
    const effDelivered = r.deliveredAt || r.readAt;
    if (effDelivered) {
      deliveredCount++;
      if (!earliestDeliveredAt || effDelivered < earliestDeliveredAt) {
        earliestDeliveredAt = effDelivered;
      }
    }
    if (r.readAt) {
      readCount++;
      if (!latestReadAt || r.readAt > latestReadAt) {
        latestReadAt = r.readAt;
      }
    }
  }

  let status: MessageDeliveryStatus = 'sent';
  if (readCount === totalRecipients) {
    status = 'read';
  } else if (deliveredCount > 0 || readCount > 0) {
    status = 'delivered';
  }

  return {
    status,
    totalRecipients,
    deliveredCount,
    readCount,
    deliveredAt: earliestDeliveredAt,
    readAt: readCount === totalRecipients ? latestReadAt : null,
  };
}
