
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QrCode, Eye, EyeOff, Users, Shield, Building2, Scan } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useEvent } from "@/contexts/EventContext";
import { ThemeToggle } from "@/components/ThemeToggle";

const Login = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { setUserType } = useEvent();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [validatorCode, setValidatorCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginType, setLoginType] = useState<'organizer' | 'validator'>('organizer');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    // Simulate login
    setTimeout(() => {
      setIsLoading(false);
      setUserType(loginType);
      toast({
        title: `Welcome to Vouch!`,
        description: `Successfully logged in as ${loginType === 'organizer' ? 'event organizer' : 'validator'}.`,
      });
      navigate("/dashboard");
    }, 1500);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4">
        {/* Header with Logo and Theme Toggle */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center justify-center flex-1">
            <img 
              src="/lovable-uploads/4dce7ee9-7ef8-428e-b5aa-588a5e9a69a1.png" 
              alt="Vouch Logo" 
              className="h-12 w-auto dark:hidden"
            />
            <img 
              src="/lovable-uploads/0c6b537f-7723-44cc-8b02-ec10c95f5f7b.png" 
              alt="Vouch Logo" 
              className="h-12 w-auto hidden dark:block"
            />
          </div>
          <ThemeToggle />
        </div>

        <Card>
          <CardHeader className="text-center space-y-4">
            <div className="mx-auto w-16 h-16 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center">
              <QrCode className="w-8 h-8 text-white" />
            </div>
            <div>
              <CardTitle className="text-2xl font-bold">Sign In to Vouch</CardTitle>
              <p className="text-gray-600 dark:text-gray-400 mt-2">Choose your account type to continue</p>
            </div>
          </CardHeader>
          <CardContent>
            <Tabs value={loginType} onValueChange={(value) => setLoginType(value as 'organizer' | 'validator')} className="w-full">
              <TabsList className="grid w-full grid-cols-2 mb-6">
                <TabsTrigger value="organizer" className="flex items-center space-x-2">
                  <Building2 className="w-4 h-4" />
                  <span>Organizer</span>
                </TabsTrigger>
                <TabsTrigger value="validator" className="flex items-center space-x-2">
                  <Scan className="w-4 h-4" />
                  <span>Validator</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="organizer" className="space-y-4">
                <div className="bg-blue-50 dark:bg-blue-900/20 p-4 rounded-lg border border-blue-200 dark:border-blue-800">
                  <div className="flex items-center space-x-2 mb-2">
                    <Shield className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                    <h3 className="font-semibold text-blue-900 dark:text-blue-100">Event Organizer</h3>
                  </div>
                  <p className="text-sm text-blue-700 dark:text-blue-300">
                    Full access to create events, manage validators, view analytics, and control all validation settings.
                  </p>
                </div>
                
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="org-email">Organization Email</Label>
                    <Input
                      id="org-email"
                      type="email"
                      placeholder="organizer@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="org-password">Password</Label>
                    <div className="relative">
                      <Input
                        id="org-password"
                        type={showPassword ? "text" : "password"}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </Button>
                    </div>
                  </div>

                  <Button type="submit" className="w-full" disabled={isLoading}>
                    {isLoading ? "Signing in..." : "Sign In as Organizer"}
                  </Button>
                </form>

                <div className="mt-4 text-center">
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Demo: organizer@event.com / password
                  </p>
                </div>
              </TabsContent>

              <TabsContent value="validator" className="space-y-4">
                <div className="bg-green-50 dark:bg-green-900/20 p-4 rounded-lg border border-green-200 dark:border-green-800">
                  <div className="flex items-center space-x-2 mb-2">
                    <Users className="w-5 h-5 text-green-600 dark:text-green-400" />
                    <h3 className="font-semibold text-green-900 dark:text-green-100">Validator</h3>
                  </div>
                  <p className="text-sm text-green-700 dark:text-green-300">
                    Scan and validate tickets at event gates. Access to scanning interface and team coordination.
                  </p>
                </div>

                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="val-email">Validator Email</Label>
                    <Input
                      id="val-email"
                      type="email"
                      placeholder="validator@event.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="val-code">Validator Code</Label>
                    <Input
                      id="val-code"
                      type="text"
                      placeholder="Enter validator code"
                      value={validatorCode}
                      onChange={(e) => setValidatorCode(e.target.value)}
                      required
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="val-password">Password</Label>
                    <div className="relative">
                      <Input
                        id="val-password"
                        type={showPassword ? "text" : "password"}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </Button>
                    </div>
                  </div>

                  <Button type="submit" className="w-full" disabled={isLoading} variant="secondary">
                    {isLoading ? "Signing in..." : "Sign In as Validator"}
                  </Button>
                </form>

                <div className="mt-4 text-center">
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Demo: validator@event.com / VAL001 / password
                  </p>
                </div>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        {/* Event Join Option */}
        <Card>
          <CardContent className="p-4">
            <div className="text-center space-y-3">
              <div className="flex items-center justify-center space-x-2">
                <Users className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span className="font-medium">Join Event Team</span>
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Have an event code? Join your validation team directly
              </p>
              <Button 
                variant="outline" 
                className="w-full"
                onClick={() => navigate("/join-event")}
              >
                Join with Event Code
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default Login;
