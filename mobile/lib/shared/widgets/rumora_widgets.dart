import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/rumora_theme.dart';
import '../models/models.dart';

class RumoraGradientHeader extends StatelessWidget {
  final String title;
  final String? subtitle;
  final Widget? trailing;
  final Widget? bottom;

  const RumoraGradientHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.trailing,
    this.bottom,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        gradient: RumoraColors.headerGradient,
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(24)),
      ),
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 12, 18, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: const TextStyle(
                            color: Color(0xFF0E3531),
                            fontSize: 22,
                            fontWeight: FontWeight.w800,
                            letterSpacing: -0.4,
                          ),
                        ),
                        if (subtitle != null)
                          Text(
                            subtitle!,
                            style: const TextStyle(
                              color: Color(0xFF1F544E),
                              fontSize: 12.5,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (trailing != null) trailing!,
                ],
              ),
              if (bottom != null) ...[
                const SizedBox(height: 12),
                bottom!,
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class RumoraAvatar extends StatelessWidget {
  final String label;
  final String? imageUrl;
  final bool isAnonymous;
  final double radius;

  const RumoraAvatar({
    super.key,
    required this.label,
    this.imageUrl,
    this.isAnonymous = false,
    this.radius = 18,
  });

  @override
  Widget build(BuildContext context) {
    if (isAnonymous) {
      return CircleAvatar(
        radius: radius,
        backgroundColor: RumoraColors.mint.withValues(alpha: 0.7),
        child: Icon(Icons.visibility_off_rounded, size: radius, color: RumoraColors.turquoiseDark),
      );
    }
    if (imageUrl != null && imageUrl!.isNotEmpty) {
      return CircleAvatar(
        radius: radius,
        backgroundImage: NetworkImage(imageUrl!),
        backgroundColor: RumoraColors.mint,
      );
    }
    final initial = label.isNotEmpty ? label[0].toUpperCase() : 'R';
    return CircleAvatar(
      radius: radius,
      backgroundColor: RumoraColors.turquoise.withValues(alpha: 0.16),
      child: Text(
        initial,
        style: TextStyle(
          color: RumoraColors.turquoiseDark,
          fontWeight: FontWeight.w800,
          fontSize: radius * 0.85,
        ),
      ),
    );
  }
}

class RumoraPollWidget extends StatelessWidget {
  final PollModel poll;
  final void Function(String optionId)? onVote;

  const RumoraPollWidget({super.key, required this.poll, this.onVote});

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: RumoraColors.background,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: RumoraColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.poll_rounded, size: 17, color: RumoraColors.turquoiseDark),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  poll.question,
                  style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ...poll.options.map((opt) {
            final isSelected = poll.myVoteOptionId == opt.id;
            return Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: poll.isClosed || onVote == null ? null : () => onVote!(opt.id),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                  decoration: BoxDecoration(
                    color: isSelected
                        ? RumoraColors.mint.withValues(alpha: 0.45)
                        : RumoraColors.white,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(
                      color: isSelected ? RumoraColors.turquoise : RumoraColors.border,
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          opt.label,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                          ),
                        ),
                      ),
                      Text(
                        '${opt.percentage}%',
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: RumoraColors.turquoiseDark,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
          }),
          Text(
            '${poll.totalVotes} votos · ${poll.isClosed ? 'Cerrada' : (poll.allowVoteChange ? 'Puedes cambiar tu voto' : 'Voto único')}',
            style: const TextStyle(fontSize: 11.5, color: RumoraColors.textSecondary),
          ),
        ],
      ),
    );
  }
}

class RumoraPostCard extends StatelessWidget {
  final RumoraPost post;
  final VoidCallback? onTap;
  final void Function(String reactionType)? onReact;
  final void Function(String optionId)? onVotePoll;
  final VoidCallback? onReport;

  const RumoraPostCard({
    super.key,
    required this.post,
    this.onTap,
    this.onReact,
    this.onVotePoll,
    this.onReport,
  });

  @override
  Widget build(BuildContext context) {
    final locationTag = post.barrioName ?? post.universityName ?? post.municipalityName;

    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(15),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (post.recommendationReason != null) ...[
                Row(
                  children: [
                    const Icon(Icons.auto_awesome_rounded, size: 13, color: RumoraColors.turquoiseDark),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        post.recommendationReason!,
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: RumoraColors.turquoiseDark,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
              ],
              Row(
                children: [
                  RumoraAvatar(
                    label: post.author.displayName,
                    imageUrl: post.author.avatarUrl,
                    isAnonymous: post.author.isAnonymous,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                post.author.displayName,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                              decoration: BoxDecoration(
                                color: RumoraColors.background,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(color: RumoraColors.border),
                              ),
                              child: Text(
                                post.postType.toUpperCase(),
                                style: const TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: RumoraColors.textSecondary,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          [
                            if (post.communityName != null) post.communityName!,
                            if (locationTag != null) locationTag,
                          ].join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12, color: RumoraColors.textSecondary),
                        ),
                      ],
                    ),
                  ),
                  if (onReport != null)
                    IconButton(
                      tooltip: 'Reportar',
                      icon: const Icon(Icons.flag_outlined, size: 19, color: RumoraColors.textSecondary),
                      onPressed: onReport,
                    ),
                ],
              ),
              if (post.title != null && post.title!.isNotEmpty) ...[
                const SizedBox(height: 10),
                Text(
                  post.title!,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                ),
              ],
              const SizedBox(height: 6),
              Text(post.content, style: Theme.of(context).textTheme.bodyMedium),
              if (post.mediaUrls.isNotEmpty) ...[
                const SizedBox(height: 10),
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: Image.network(
                    '${AppConfig.apiBaseUrl}${post.mediaUrls.first}',
                    height: 190,
                    width: double.infinity,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => Container(
                      height: 90,
                      color: RumoraColors.background,
                      alignment: Alignment.center,
                      child: const Text('Imagen adjunta', style: TextStyle(color: RumoraColors.textSecondary)),
                    ),
                  ),
                ),
              ],
              if (post.poll != null)
                RumoraPollWidget(poll: post.poll!, onVote: onVotePoll),
              if (post.tags.isNotEmpty) ...[
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: post.tags
                      .map((t) => Text(
                            '#$t',
                            style: const TextStyle(
                              fontSize: 12,
                              color: RumoraColors.turquoiseDark,
                              fontWeight: FontWeight.w600,
                            ),
                          ))
                      .toList(),
                ),
              ],
              const SizedBox(height: 10),
              const Divider(height: 1, color: RumoraColors.border),
              const SizedBox(height: 6),
              Row(
                children: [
                  _CompactAction(
                    icon: post.myReaction == 'upvote'
                        ? Icons.arrow_circle_up_rounded
                        : Icons.arrow_circle_up_outlined,
                    label: '${post.upvoteCount}',
                    active: post.myReaction == 'upvote',
                    onTap: onReact != null ? () => onReact!('upvote') : null,
                  ),
                  const SizedBox(width: 12),
                  _CompactAction(
                    icon: post.myReaction == 'fire'
                        ? Icons.local_fire_department_rounded
                        : Icons.local_fire_department_outlined,
                    label: '${post.reactionCount}',
                    active: post.myReaction == 'fire',
                    onTap: onReact != null ? () => onReact!('fire') : null,
                  ),
                  const SizedBox(width: 12),
                  _CompactAction(
                    icon: Icons.chat_bubble_outline_rounded,
                    label: '${post.commentCount}',
                    onTap: onTap,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CompactAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool active;
  final VoidCallback? onTap;

  const _CompactAction({
    required this.icon,
    required this.label,
    this.active = false,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final color = active ? RumoraColors.turquoiseDark : RumoraColors.textSecondary;
    return InkWell(
      borderRadius: BorderRadius.circular(999),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 19, color: color),
            const SizedBox(width: 5),
            Text(
              label,
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: color),
            ),
          ],
        ),
      ),
    );
  }
}

class RumoraAdCard extends StatelessWidget {
  final SponsoredAd ad;
  final VoidCallback? onClickTracked;

  const RumoraAdCard({super.key, required this.ad, this.onClickTracked});

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: RumoraColors.coral.withValues(alpha: 0.45)),
        ),
        padding: const EdgeInsets.all(15),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: RumoraColors.coral.withValues(alpha: 0.22),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    ad.label,
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFF91442B),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    ad.businessName,
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(ad.title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(ad.body, style: Theme.of(context).textTheme.bodyMedium),
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerRight,
              child: OutlinedButton.icon(
                onPressed: () async {
                  onClickTracked?.call();
                  final uri = Uri.tryParse(ad.targetUrl);
                  if (uri != null) {
                    await launchUrl(uri, mode: LaunchMode.externalApplication);
                  }
                },
                icon: const Icon(Icons.open_in_new_rounded, size: 16),
                label: Text(ad.ctaLabel),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class RumoraEmptyState extends StatelessWidget {
  final IconData icon;
  final String title;
  final String message;
  final String? actionLabel;
  final VoidCallback? onAction;

  const RumoraEmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.actionLabel,
    this.onAction,
  });

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircleAvatar(
              radius: 30,
              backgroundColor: RumoraColors.mint.withValues(alpha: 0.5),
              child: Icon(icon, size: 30, color: RumoraColors.turquoiseDark),
            ),
            const SizedBox(height: 14),
            Text(title, style: Theme.of(context).textTheme.titleMedium, textAlign: TextAlign.center),
            const SizedBox(height: 6),
            Text(message, style: Theme.of(context).textTheme.bodySmall, textAlign: TextAlign.center),
            if (actionLabel != null && onAction != null) ...[
              const SizedBox(height: 14),
              ElevatedButton(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}
