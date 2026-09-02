import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import React from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";

import { AppHeader } from "@/components/AppHeader";
import { ThemeToggleButton } from "@/components/ThemeToggleButton";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";

export default function OrganizerDashboard() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { events, validators, scanHistory, logout } = useAuth();

  const activeValidators = validators.filter((v) => v.active).length;

  const activeEvents = events.filter((e) => e.status === "active");
  const hasActiveEvents = activeEvents.length > 0;

  const displayEvents = hasActiveEvents
    ? activeEvents
    : events.filter((e) => e.status !== "completed");

  const totalTickets = displayEvents.reduce((acc, e) => acc + e.ticketsSold, 0);
  const totalValidated = displayEvents.reduce(
    (acc, e) => acc + e.ticketsValidated,
    0
  );
  const validationRate =
    totalTickets > 0 ? Math.round((totalValidated / totalTickets) * 100) : 0;

  const recentScans = scanHistory.slice(0, 4);

  const handleLogout = async () => {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    await logout();
    router.replace("/login");
  };

  const handleQuickAction = async (route: any) => {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.navigate(route);
  };

  const scanStatusColor = {
    valid: colors.success,
    invalid: colors.destructive,
    already_used: colors.warning,
  };

  const scanStatusIcon = {
    valid: "checkmark",
    invalid: "close",
    already_used: "warning",
  } as const;

  const formatTime = (iso: string) => {
    const diff = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (diff < 1) return "Just now";
    if (diff < 60) return `${diff}m ago`;
    return `${Math.floor(diff / 60)}h ago`;
  };

  const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    onlineBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.muted,
      borderRadius: 20,
      paddingHorizontal: 12,
      paddingVertical: 5,
    },
    onlineDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.success,
    },
    onlineText: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: colors.foreground,
    },
    iconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.muted,
      alignItems: "center",
      justifyContent: "center",
    },
    scroll: { flex: 1 },
    scrollContent: {
      padding: 16,
      paddingBottom: insets.bottom + (Platform.OS === "web" ? 100 : 120),
      gap: 28,
    },
    heroCard: {
      backgroundColor: colors.card,
      borderRadius: 24,
      padding: 24,
      borderWidth: 1,
      borderColor: colors.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.05,
      shadowRadius: 16,
      elevation: 2,
    },
    heroHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 24,
    },
    liveBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
    },
    liveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.success,
    },
    liveText: {
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
      letterSpacing: 0.5,
    },
    heroTitle: {
      fontSize: 13,
      fontFamily: "Inter_500Medium",
      color: colors.mutedForeground,
      flex: 1,
      textAlign: "right",
      marginLeft: 12,
    },
    heroMain: {
      alignItems: "center",
      marginBottom: 28,
    },
    heroPercentage: {
      fontSize: 64,
      fontFamily: "Inter_700Bold",
      color: colors.foreground,
      letterSpacing: -2.5,
      lineHeight: 72,
    },
    heroSub: {
      fontSize: 15,
      fontFamily: "Inter_500Medium",
      color: colors.mutedForeground,
      marginTop: 2,
    },
    progressBarBg: {
      height: 14,
      backgroundColor: colors.muted,
      borderRadius: 7,
      overflow: "hidden",
      marginBottom: 28,
    },
    progressBarFill: {
      height: "100%",
      backgroundColor: colors.primary,
      borderRadius: 7,
    },
    heroFooter: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    heroFooterItem: {
      flex: 1,
      alignItems: "center",
      gap: 4,
    },
    heroFooterDivider: {
      width: 1,
      height: 32,
      backgroundColor: colors.border,
    },
    heroFooterVal: {
      fontSize: 20,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
    },
    heroFooterLabel: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
    },
    actionsRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 4,
    },
    actionBtn: {
      flex: 1,
      alignItems: "center",
      gap: 8,
    },
    actionIconBg: {
      width: 60,
      height: 60,
      borderRadius: 20,
      backgroundColor: colors.card,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.04,
      shadowRadius: 8,
      elevation: 1,
    },
    actionLabel: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: colors.foreground,
    },
    section: {
      gap: 16,
    },
    sectionHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingHorizontal: 4,
    },
    sectionTitle: {
      fontSize: 18,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
    },
    seeAllText: {
      fontSize: 14,
      fontFamily: "Inter_500Medium",
      color: colors.primary,
    },
    eventCard: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.card,
      padding: 16,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.02,
      shadowRadius: 6,
      elevation: 1,
    },
    eventIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      backgroundColor: colors.primary + "1A",
      alignItems: "center",
      justifyContent: "center",
      marginRight: 14,
    },
    eventInfo: {
      flex: 1,
    },
    eventName: {
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
      marginBottom: 3,
    },
    eventVenue: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
    },
    eventStats: {
      alignItems: "flex-end",
    },
    eventPct: {
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
      marginBottom: 3,
    },
    eventFraction: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: colors.mutedForeground,
    },
    activityCard: {
      backgroundColor: colors.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.02,
      shadowRadius: 6,
      elevation: 1,
    },
    scanRow: {
      flexDirection: "row",
      alignItems: "center",
      padding: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    scanIconBg: {
      width: 40,
      height: 40,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 14,
    },
    scanInfo: {
      flex: 1,
    },
    scanHolder: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
      marginBottom: 3,
    },
    scanMeta: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
    },
    scanTime: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: colors.mutedForeground,
    },
  });

  return (
    <View style={s.root}>
      <AppHeader
        center={
          <View style={s.onlineBadge}>
            <View style={s.onlineDot} />
            <Text style={s.onlineText}>System Online</Text>
          </View>
        }
        right={
          <>
            <ThemeToggleButton style={s.iconBtn} />
            <Pressable style={s.iconBtn} onPress={handleLogout}>
              <Ionicons
                name="log-out-outline"
                size={18}
                color={colors.mutedForeground}
              />
            </Pressable>
          </>
        }
      />

      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Command Center Hero */}
        <Animated.View entering={FadeInDown.duration(400).delay(50)}>
          <View style={s.heroCard}>
            <View style={s.heroHeader}>
              <View style={s.liveBadge}>
                <View
                  style={[
                    s.liveDot,
                    !hasActiveEvents && { backgroundColor: colors.mutedForeground },
                  ]}
                />
                <Text
                  style={[
                    s.liveText,
                    !hasActiveEvents && { color: colors.mutedForeground },
                  ]}
                >
                  {hasActiveEvents ? "LIVE" : "UPCOMING"}
                </Text>
              </View>
              <Text style={s.heroTitle} numberOfLines={1}>
                {hasActiveEvents
                  ? activeEvents.map((e) => e.name).join(", ")
                  : displayEvents.length > 0
                  ? displayEvents[0].name
                  : "No scheduled events"}
              </Text>
            </View>

            <View style={s.heroMain}>
              <Text style={s.heroPercentage}>{validationRate}%</Text>
              <Text style={s.heroSub}>Attendance Rate</Text>
            </View>

            <View style={s.progressBarBg}>
              <View
                style={[s.progressBarFill, { width: `${validationRate}%` }]}
              />
            </View>

            <View style={s.heroFooter}>
              <View style={s.heroFooterItem}>
                <Text style={s.heroFooterVal}>
                  {totalValidated.toLocaleString()}
                </Text>
                <Text style={s.heroFooterLabel}>Scanned</Text>
              </View>
              <View style={s.heroFooterDivider} />
              <View style={s.heroFooterItem}>
                <Text style={s.heroFooterVal}>
                  {(totalTickets - totalValidated).toLocaleString()}
                </Text>
                <Text style={s.heroFooterLabel}>Remaining</Text>
              </View>
              <View style={s.heroFooterDivider} />
              <View style={s.heroFooterItem}>
                <Text style={s.heroFooterVal}>{activeValidators}</Text>
                <Text style={s.heroFooterLabel}>Validators</Text>
              </View>
            </View>
          </View>
        </Animated.View>

        {/* Quick Actions */}
        <Animated.View entering={FadeInDown.duration(400).delay(100)}>
          <View style={s.actionsRow}>
            <Pressable
              style={s.actionBtn}
              onPress={() => handleQuickAction("/organizer/scan")}
            >
              <View style={s.actionIconBg}>
                <Ionicons name="scan" size={24} color={colors.foreground} />
              </View>
              <Text style={s.actionLabel}>Scan</Text>
            </Pressable>
            <Pressable
              style={s.actionBtn}
              onPress={() => handleQuickAction("/organizer/events")}
            >
              <View style={s.actionIconBg}>
                <Ionicons name="calendar" size={24} color={colors.foreground} />
              </View>
              <Text style={s.actionLabel}>Events</Text>
            </Pressable>
            <Pressable
              style={s.actionBtn}
              onPress={() => handleQuickAction("/organizer/validators")}
            >
              <View style={s.actionIconBg}>
                <Ionicons name="people" size={24} color={colors.foreground} />
              </View>
              <Text style={s.actionLabel}>Team</Text>
            </Pressable>
            <Pressable
              style={s.actionBtn}
              onPress={() => handleQuickAction("/organizer/analytics")}
            >
              <View style={s.actionIconBg}>
                <Ionicons
                  name="bar-chart"
                  size={24}
                  color={colors.foreground}
                />
              </View>
              <Text style={s.actionLabel}>Activity</Text>
            </Pressable>
          </View>
        </Animated.View>

        {/* Event Breakdown */}
        {displayEvents.length > 0 && (
          <Animated.View entering={FadeInDown.duration(400).delay(150)}>
            <View style={s.section}>
              <View style={s.sectionHeader}>
                <Text style={s.sectionTitle}>Event Breakdown</Text>
              </View>
              {displayEvents.map((event) => {
                const pct =
                  event.ticketsSold > 0
                    ? Math.round(
                        (event.ticketsValidated / event.ticketsSold) * 100
                      )
                    : 0;
                return (
                  <View key={event.id} style={s.eventCard}>
                    <View style={s.eventIcon}>
                      <Ionicons
                        name="ticket"
                        size={20}
                        color={colors.primary}
                      />
                    </View>
                    <View style={s.eventInfo}>
                      <Text style={s.eventName}>{event.name}</Text>
                      <Text style={s.eventVenue}>{event.venue}</Text>
                    </View>
                    <View style={s.eventStats}>
                      <Text style={s.eventPct}>{pct}%</Text>
                      <Text style={s.eventFraction}>
                        {event.ticketsValidated}/{event.ticketsSold}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </Animated.View>
        )}

        {/* Recent Scans */}
        {recentScans.length > 0 && (
          <Animated.View entering={FadeInDown.duration(400).delay(200)}>
            <View style={s.section}>
              <View style={s.sectionHeader}>
                <Text style={s.sectionTitle}>Live Activity</Text>
                <Pressable
                  onPress={() => handleQuickAction("/organizer/analytics")}
                >
                  <Text style={s.seeAllText}>See all</Text>
                </Pressable>
              </View>
              <View style={s.activityCard}>
                {recentScans.map((scan, i) => {
                  const isLast = i === recentScans.length - 1;
                  const statusColor = scanStatusColor[scan.status];
                  const iconName = scanStatusIcon[scan.status];
                  return (
                    <View
                      key={scan.id}
                      style={[s.scanRow, isLast && { borderBottomWidth: 0 }]}
                    >
                      <View
                        style={[
                          s.scanIconBg,
                          { backgroundColor: statusColor + "26" },
                        ]}
                      >
                        <Ionicons
                          name={iconName}
                          size={20}
                          color={statusColor}
                        />
                      </View>
                      <View style={s.scanInfo}>
                        <Text style={s.scanHolder}>{scan.holderName}</Text>
                        <Text style={s.scanMeta}>
                          {scan.ticketId} · {scan.gate}
                        </Text>
                      </View>
                      <Text style={s.scanTime}>
                        {formatTime(scan.timestamp)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          </Animated.View>
        )}
      </ScrollView>
    </View>
  );
}
